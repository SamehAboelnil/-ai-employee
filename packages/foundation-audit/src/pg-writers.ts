import { and, asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type {
  ActivityEvent,
  AuditEvent,
} from "@ai-employee/foundation-contracts";
import {
  activityEvents,
  auditEvents,
  createDb,
  type Db,
} from "@ai-employee/foundation-db";
import type { ActivityWriter, AuditWriter } from "./writers.js";

function asPayload(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

/** Append-only audit writer backed by `audit_events` (DB trigger blocks UPDATE/DELETE). */
export class PostgresAuditWriter implements AuditWriter {
  constructor(private db: Db) {}

  static fromEnv(connectionString?: string): PostgresAuditWriter {
    return new PostgresAuditWriter(createDb(connectionString));
  }

  async append(
    event: Omit<AuditEvent, "id" | "createdAt"> & {
      id?: string;
      createdAt?: string;
    },
  ): Promise<AuditEvent> {
    const id = event.id ?? randomUUID();
    const createdAt = event.createdAt ? new Date(event.createdAt) : new Date();
    const [row] = await this.db
      .insert(auditEvents)
      .values({
        id,
        officeId: event.officeId,
        caseId: event.caseId ?? null,
        actor: event.actor,
        type: event.type,
        payloadJson: event.payload ?? {},
        createdAt,
      })
      .returning();
    if (!row) throw new Error("audit_append_failed");
    return {
      id: row.id,
      officeId: row.officeId,
      caseId: row.caseId ?? undefined,
      actor: row.actor,
      type: row.type as AuditEvent["type"],
      payload: asPayload(row.payloadJson),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(officeId: string, caseId?: string): Promise<AuditEvent[]> {
    const rows = caseId
      ? await this.db
          .select()
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.officeId, officeId),
              eq(auditEvents.caseId, caseId),
            ),
          )
          .orderBy(asc(auditEvents.createdAt))
      : await this.db
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.officeId, officeId))
          .orderBy(asc(auditEvents.createdAt));

    return rows.map((row) => ({
      id: row.id,
      officeId: row.officeId,
      caseId: row.caseId ?? undefined,
      actor: row.actor,
      type: row.type as AuditEvent["type"],
      payload: asPayload(row.payloadJson),
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

export class PostgresActivityWriter implements ActivityWriter {
  constructor(private db: Db) {}

  static fromEnv(connectionString?: string): PostgresActivityWriter {
    return new PostgresActivityWriter(createDb(connectionString));
  }

  async emit(
    event: Omit<ActivityEvent, "id" | "createdAt"> & {
      id?: string;
      createdAt?: string;
    },
  ): Promise<ActivityEvent> {
    const id = event.id ?? randomUUID();
    const createdAt = event.createdAt ? new Date(event.createdAt) : new Date();
    const [row] = await this.db
      .insert(activityEvents)
      .values({
        id,
        officeId: event.officeId,
        caseId: event.caseId,
        turnId: event.turnId,
        type: event.type,
        statusLine: event.statusLine ?? null,
        payloadJson: event.payload ?? {},
        createdAt,
      })
      .returning();
    if (!row) throw new Error("activity_emit_failed");
    return {
      id: row.id,
      officeId: row.officeId,
      caseId: row.caseId,
      turnId: row.turnId,
      type: row.type as ActivityEvent["type"],
      statusLine: row.statusLine ?? undefined,
      payload: asPayload(row.payloadJson),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(
    officeId: string,
    caseId: string,
    turnId?: string,
  ): Promise<ActivityEvent[]> {
    const rows = turnId
      ? await this.db
          .select()
          .from(activityEvents)
          .where(
            and(
              eq(activityEvents.officeId, officeId),
              eq(activityEvents.caseId, caseId),
              eq(activityEvents.turnId, turnId),
            ),
          )
          .orderBy(asc(activityEvents.createdAt))
      : await this.db
          .select()
          .from(activityEvents)
          .where(
            and(
              eq(activityEvents.officeId, officeId),
              eq(activityEvents.caseId, caseId),
            ),
          )
          .orderBy(asc(activityEvents.createdAt));

    return rows.map((row) => ({
      id: row.id,
      officeId: row.officeId,
      caseId: row.caseId,
      turnId: row.turnId,
      type: row.type as ActivityEvent["type"],
      statusLine: row.statusLine ?? undefined,
      payload: asPayload(row.payloadJson),
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
