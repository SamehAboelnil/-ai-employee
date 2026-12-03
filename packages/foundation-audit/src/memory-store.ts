import { randomUUID } from "node:crypto";
import type { ActivityEvent, AuditEvent } from "@ai-employee/foundation-contracts";
import type { ActivityWriter, AuditWriter } from "./writers.js";

/** In-memory audit/activity for vertical-slice proto (swap for Postgres writers). */
export class MemoryAuditWriter implements AuditWriter {
  private events: AuditEvent[] = [];

  async append(
    event: Omit<AuditEvent, "id" | "createdAt"> & { id?: string; createdAt?: string },
  ): Promise<AuditEvent> {
    const row: AuditEvent = {
      ...event,
      payload: event.payload ?? {},
      id: event.id ?? randomUUID(),
      createdAt: event.createdAt ?? new Date().toISOString(),
    };
    this.events.push(row);
    return row;
  }

  async list(officeId: string, caseId?: string): Promise<AuditEvent[]> {
    return this.events.filter(
      (e) =>
        e.officeId === officeId && (caseId ? e.caseId === caseId : true),
    );
  }
}

export class MemoryActivityWriter implements ActivityWriter {
  private events: ActivityEvent[] = [];

  async emit(
    event: Omit<ActivityEvent, "id" | "createdAt"> & { id?: string; createdAt?: string },
  ): Promise<ActivityEvent> {
    const row: ActivityEvent = {
      ...event,
      payload: event.payload ?? {},
      id: event.id ?? randomUUID(),
      createdAt: event.createdAt ?? new Date().toISOString(),
    };
    this.events.push(row);
    return row;
  }

  async list(
    officeId: string,
    caseId: string,
    turnId?: string,
  ): Promise<ActivityEvent[]> {
    return this.events.filter(
      (e) =>
        e.officeId === officeId &&
        e.caseId === caseId &&
        (turnId ? e.turnId === turnId : true),
    );
  }
}
