import { randomUUID } from "node:crypto";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import type {
  OutboxJobType,
  OutboxStatus,
} from "@ai-employee/foundation-contracts";
import { createDb, type Db } from "./client.js";
import { outbox } from "./schema.js";

export type OutboxRecord = {
  id: string;
  officeId: string;
  type: string;
  payloadJson: Record<string, unknown>;
  idempotencyKey: string;
  status: OutboxStatus | string;
  attempts: number;
  nextAt: Date;
};

/** Row shape used by Postgres Case store helpers (ISO nextAt). */
export type OutboxRow = {
  id: string;
  officeId: string;
  type: string;
  payloadJson: Record<string, unknown>;
  idempotencyKey: string;
  status: string;
  attempts: number;
  nextAt: string;
};

export type EnqueueOutboxInput = {
  officeId: string;
  type: OutboxJobType | string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  nextAt?: Date;
};

export type EnqueueOutboxResult = {
  id: string;
  created: boolean;
  record: OutboxRecord;
};

export type OutboxStore = {
  /** When true, API should flush due jobs in-process (memory mode / CI). */
  readonly inlineFlush: boolean;
  enqueue(input: EnqueueOutboxInput): Promise<EnqueueOutboxResult>;
  claimDue(limit?: number): Promise<OutboxRecord[]>;
  markSent(id: string): Promise<void>;
  markFailed(
    id: string,
    opts?: { error?: string; maxAttempts?: number },
  ): Promise<"retry" | "dead">;
  getByIdempotencyKey(
    officeId: string,
    idempotencyKey: string,
  ): Promise<OutboxRecord | null>;
};

const DEFAULT_MAX_ATTEMPTS = 8;

function asPayload(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function mapRecord(row: typeof outbox.$inferSelect): OutboxRecord {
  return {
    id: row.id,
    officeId: row.officeId,
    type: row.type,
    payloadJson: asPayload(row.payloadJson),
    idempotencyKey: row.idempotencyKey,
    status: row.status,
    attempts: row.attempts,
    nextAt: row.nextAt,
  };
}

function mapOutbox(row: typeof outbox.$inferSelect): OutboxRow {
  const rec = mapRecord(row);
  return {
    ...rec,
    status: String(rec.status),
    nextAt: rec.nextAt.toISOString(),
  };
}

/** Exponential backoff capped at 5 minutes. */
export function outboxBackoffMs(attempts: number): number {
  const exp = Math.min(Math.max(attempts, 1), 10);
  return Math.min(300_000, 1000 * 2 ** exp);
}

export class MemoryOutboxStore implements OutboxStore {
  readonly inlineFlush = true;
  private rows = new Map<string, OutboxRecord>();

  async enqueue(input: EnqueueOutboxInput): Promise<EnqueueOutboxResult> {
    const existing = [...this.rows.values()].find(
      (r) =>
        r.officeId === input.officeId &&
        r.idempotencyKey === input.idempotencyKey,
    );
    if (existing) {
      return { id: existing.id, created: false, record: existing };
    }
    const id = randomUUID();
    const record: OutboxRecord = {
      id,
      officeId: input.officeId,
      type: input.type,
      payloadJson: { ...input.payload },
      idempotencyKey: input.idempotencyKey,
      status: "pending",
      attempts: 0,
      nextAt: input.nextAt ?? new Date(),
    };
    this.rows.set(id, record);
    return { id, created: true, record };
  }

  async claimDue(limit = 10): Promise<OutboxRecord[]> {
    const now = Date.now();
    const due = [...this.rows.values()]
      .filter((r) => r.status === "pending" && r.nextAt.getTime() <= now)
      .sort((a, b) => a.nextAt.getTime() - b.nextAt.getTime())
      .slice(0, limit);
    const claimed: OutboxRecord[] = [];
    for (const row of due) {
      const next: OutboxRecord = {
        ...row,
        status: "processing",
        attempts: row.attempts + 1,
      };
      this.rows.set(row.id, next);
      claimed.push(next);
    }
    return claimed;
  }

  async markSent(id: string): Promise<void> {
    const row = this.rows.get(id);
    if (!row) return;
    this.rows.set(id, { ...row, status: "sent" });
  }

  async markFailed(
    id: string,
    opts?: { error?: string; maxAttempts?: number },
  ): Promise<"retry" | "dead"> {
    const row = this.rows.get(id);
    if (!row) return "dead";
    const maxAttempts = opts?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    const payload = { ...row.payloadJson };
    if (opts?.error) payload.lastError = opts.error;
    if (row.attempts >= maxAttempts) {
      this.rows.set(id, { ...row, status: "dead", payloadJson: payload });
      return "dead";
    }
    this.rows.set(id, {
      ...row,
      status: "pending",
      payloadJson: payload,
      nextAt: new Date(Date.now() + outboxBackoffMs(row.attempts)),
    });
    return "retry";
  }

  async getByIdempotencyKey(
    officeId: string,
    idempotencyKey: string,
  ): Promise<OutboxRecord | null> {
    return (
      [...this.rows.values()].find(
        (r) => r.officeId === officeId && r.idempotencyKey === idempotencyKey,
      ) ?? null
    );
  }

  /** Test helper */
  dump(): OutboxRecord[] {
    return [...this.rows.values()];
  }
}

export class PostgresOutboxStore implements OutboxStore {
  readonly inlineFlush = false;

  constructor(private db: Db) {}

  static fromEnv(connectionString?: string): PostgresOutboxStore {
    return new PostgresOutboxStore(createDb(connectionString));
  }

  async enqueue(input: EnqueueOutboxInput): Promise<EnqueueOutboxResult> {
    const existing = await this.getByIdempotencyKey(
      input.officeId,
      input.idempotencyKey,
    );
    if (existing) {
      return { id: existing.id, created: false, record: existing };
    }

    try {
      const [row] = await this.db
        .insert(outbox)
        .values({
          officeId: input.officeId,
          type: input.type,
          payloadJson: input.payload,
          idempotencyKey: input.idempotencyKey,
          status: "pending",
          attempts: 0,
          nextAt: input.nextAt ?? new Date(),
        })
        .onConflictDoNothing({
          target: [outbox.officeId, outbox.idempotencyKey],
        })
        .returning();
      if (row) {
        return { id: row.id, created: true, record: mapRecord(row) };
      }
      const again = await this.getByIdempotencyKey(
        input.officeId,
        input.idempotencyKey,
      );
      if (again) {
        return { id: again.id, created: false, record: again };
      }
      throw new Error("outbox_enqueue_failed");
    } catch (err) {
      const again = await this.getByIdempotencyKey(
        input.officeId,
        input.idempotencyKey,
      );
      if (again) {
        return { id: again.id, created: false, record: again };
      }
      throw err;
    }
  }

  async claimDue(limit = 10): Promise<OutboxRecord[]> {
    const result = await this.db.execute(sql`
      UPDATE outbox AS o
      SET
        status = 'processing',
        attempts = o.attempts + 1
      FROM (
        SELECT id
        FROM outbox
        WHERE status = 'pending'
          AND next_at <= now()
        ORDER BY next_at ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      ) AS due
      WHERE o.id = due.id
      RETURNING
        o.id,
        o.office_id,
        o.type,
        o.payload_json,
        o.idempotency_key,
        o.status,
        o.attempts,
        o.next_at
    `);

    const rows = (result as unknown as Array<Record<string, unknown>>) ?? [];
    return rows.map((r) => ({
      id: String(r.id),
      officeId: String(r.office_id),
      type: String(r.type),
      payloadJson: asPayload(r.payload_json),
      idempotencyKey: String(r.idempotency_key),
      status: String(r.status),
      attempts: Number(r.attempts ?? 0),
      nextAt: new Date(String(r.next_at)),
    }));
  }

  async markSent(id: string): Promise<void> {
    await this.db
      .update(outbox)
      .set({ status: "sent" })
      .where(eq(outbox.id, id));
  }

  async markFailed(
    id: string,
    opts?: { error?: string; maxAttempts?: number },
  ): Promise<"retry" | "dead"> {
    const [row] = await this.db
      .select()
      .from(outbox)
      .where(eq(outbox.id, id))
      .limit(1);
    if (!row) return "dead";

    const maxAttempts = opts?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    const payload = asPayload(row.payloadJson);
    if (opts?.error) payload.lastError = opts.error;

    if (row.attempts >= maxAttempts) {
      await this.db
        .update(outbox)
        .set({ status: "dead", payloadJson: payload })
        .where(eq(outbox.id, id));
      return "dead";
    }

    await this.db
      .update(outbox)
      .set({
        status: "pending",
        payloadJson: payload,
        nextAt: new Date(Date.now() + outboxBackoffMs(row.attempts)),
      })
      .where(eq(outbox.id, id));
    return "retry";
  }

  async getByIdempotencyKey(
    officeId: string,
    idempotencyKey: string,
  ): Promise<OutboxRecord | null> {
    const [row] = await this.db
      .select()
      .from(outbox)
      .where(
        and(
          eq(outbox.officeId, officeId),
          eq(outbox.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);
    return row ? mapRecord(row) : null;
  }
}

export type CreateOutboxStoreOptions = {
  /** memory (default, CI/smoke) | postgres (Compose worker) */
  mode?: "memory" | "postgres";
  connectionString?: string;
};

export function createOutboxStore(
  opts: CreateOutboxStoreOptions = {},
): OutboxStore {
  const mode =
    opts.mode ??
    (process.env.OUTBOX_MODE === "postgres" ? "postgres" : "memory");
  if (mode === "postgres") {
    return PostgresOutboxStore.fromEnv(opts.connectionString);
  }
  return new MemoryOutboxStore();
}

/**
 * Claim due jobs and run handler. Marks sent on success; retries/dead on throw.
 */
export async function processDueOutbox(
  store: OutboxStore,
  handler: (job: OutboxRecord) => Promise<void>,
  opts?: { limit?: number; maxAttempts?: number },
): Promise<{ claimed: number; sent: number; failed: number; dead: number }> {
  const claimed = await store.claimDue(opts?.limit ?? 10);
  let sent = 0;
  let failed = 0;
  let dead = 0;
  for (const job of claimed) {
    try {
      await handler(job);
      await store.markSent(job.id);
      sent += 1;
    } catch (err) {
      const outcome = await store.markFailed(job.id, {
        error: err instanceof Error ? err.message : String(err),
        maxAttempts: opts?.maxAttempts,
      });
      if (outcome === "dead") dead += 1;
      else failed += 1;
    }
  }
  return { claimed: claimed.length, sent, failed, dead };
}

/** Insert outbox row; no-op on (office_id, idempotency_key) conflict. */
export async function enqueueOutbox(
  db: Db,
  input: {
    officeId: string;
    type: string;
    payloadJson?: Record<string, unknown>;
    idempotencyKey?: string;
    nextAt?: Date;
  },
): Promise<OutboxRow> {
  const idempotencyKey = input.idempotencyKey ?? randomUUID();
  const inserted = await db
    .insert(outbox)
    .values({
      officeId: input.officeId,
      type: input.type,
      payloadJson: input.payloadJson ?? {},
      idempotencyKey,
      status: "pending",
      attempts: 0,
      nextAt: input.nextAt ?? new Date(),
    })
    .onConflictDoNothing({
      target: [outbox.officeId, outbox.idempotencyKey],
    })
    .returning();

  if (inserted[0]) return mapOutbox(inserted[0]);

  const [existing] = await db
    .select()
    .from(outbox)
    .where(
      and(
        eq(outbox.officeId, input.officeId),
        eq(outbox.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  if (!existing) throw new Error("outbox_enqueue_failed");
  return mapOutbox(existing);
}

/**
 * Claim due pending rows (status → processing).
 * Prefer SKIP LOCKED path via PostgresOutboxStore.claimDue for production workers;
 * this helper remains for callers that already hold a Db.
 */
export async function claimOutboxBatch(
  db: Db,
  limit = 10,
): Promise<OutboxRow[]> {
  const now = new Date();
  const due = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.status, "pending"), lte(outbox.nextAt, now)))
    .orderBy(asc(outbox.nextAt))
    .limit(limit);

  const claimed: OutboxRow[] = [];
  for (const row of due) {
    const updated = await db
      .update(outbox)
      .set({
        status: "processing",
        attempts: sql`${outbox.attempts} + 1`,
      })
      .where(and(eq(outbox.id, row.id), eq(outbox.status, "pending")))
      .returning();
    if (updated[0]) claimed.push(mapOutbox(updated[0]));
  }
  return claimed;
}

export async function completeOutbox(db: Db, id: string): Promise<void> {
  await db.update(outbox).set({ status: "done" }).where(eq(outbox.id, id));
}

export async function failOutbox(
  db: Db,
  id: string,
  opts?: { retryInMs?: number },
): Promise<void> {
  const retryInMs = opts?.retryInMs ?? 30_000;
  await db
    .update(outbox)
    .set({
      status: "pending",
      nextAt: new Date(Date.now() + retryInMs),
    })
    .where(eq(outbox.id, id));
}
