import type {
  ActivityEvent,
  ActivityEventType,
  AuditEvent,
  AuditEventType,
} from "@ai-employee/foundation-contracts";

export interface AuditWriter {
  append(event: Omit<AuditEvent, "id" | "createdAt"> & { id?: string; createdAt?: string }): Promise<AuditEvent>;
  list(officeId: string, caseId?: string): Promise<AuditEvent[]>;
}

export interface ActivityWriter {
  emit(
    event: Omit<ActivityEvent, "id" | "createdAt"> & { id?: string; createdAt?: string },
  ): Promise<ActivityEvent>;
  list(officeId: string, caseId: string, turnId?: string): Promise<ActivityEvent[]>;
}

export type { AuditEventType, ActivityEventType };
