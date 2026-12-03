import { and, asc, eq, lte, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Db } from "./client.js";
import { outbox } from "./schema.js";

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

function asPayload(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function mapOutbox(row: typeof outbox.$inferSelect): OutboxRow {
  return {
    id: row.id,
    officeId: row.officeId,
    type: row.type,
    payloadJson: asPayload(row.payloadJson),
    idempotencyKey: row.idempotencyKey,
    status: row.status,
    attempts: row.attempts,
    nextAt: row.nextAt.toISOString(),
  };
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

/** Claim due pending rows for the worker (status → processing). */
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
  await db
    .update(outbox)
    .set({ status: "done" })
    .where(eq(outbox.id, id));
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
