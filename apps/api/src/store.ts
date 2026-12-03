import { randomUUID } from "node:crypto";
import type { CaseState } from "@ai-employee/foundation-agent";

export type MessageRow = {
  id: string;
  caseId: string;
  officeId: string;
  direction: "inbound" | "outbound";
  channel: string;
  body: string;
  actor: string;
  createdAt: string;
};

export type DemoOffice = {
  tenantId: string;
  officeId: string;
  employeeId: string;
  employeeName: string;
};

export type InternalTaskRow = {
  id: string;
  officeId: string;
  caseId?: string;
  title: string;
  status: "open" | "done";
  createdAt: string;
};

/**
 * In-memory runtime store for the vertical-slice prototype.
 * Postgres migrations exist; wire repos in core-runtime lane.
 */
export class ProtoStore {
  demo: DemoOffice;
  cases = new Map<string, CaseState & { lastInbound?: string }>();
  messages: MessageRow[] = [];
  internalTasks: InternalTaskRow[] = [];

  constructor() {
    const officeId = process.env.DEMO_OFFICE_ID ?? "11111111-1111-4111-8111-111111111111";
    const tenantId = process.env.DEMO_TENANT_ID ?? "22222222-2222-4222-8222-222222222222";
    const employeeId =
      process.env.DEMO_EMPLOYEE_ID ?? "33333333-3333-4333-8333-333333333333";
    this.demo = {
      tenantId,
      officeId,
      employeeId,
      employeeName: process.env.DEMO_EMPLOYEE_NAME ?? "Alex",
    };
  }

  getOrCreateCase(args: {
    officeId: string;
    caseId?: string;
    customerRef: string;
    channel: string;
  }): CaseState & { lastInbound?: string } {
    if (args.caseId) {
      const existing = this.cases.get(args.caseId);
      if (existing) return existing;
    }
    const id = args.caseId ?? randomUUID();
    const row: CaseState & { lastInbound?: string } = {
      id,
      officeId: args.officeId,
      channel: args.channel,
      customerRef: args.customerRef,
      takenOverBy: null,
      disclosureShownAt: null,
    };
    this.cases.set(id, row);
    return row;
  }

  loadCase(officeId: string, caseId: string) {
    const row = this.cases.get(caseId);
    if (!row || row.officeId !== officeId) return null;
    return row;
  }

  addMessage(row: Omit<MessageRow, "id" | "createdAt"> & { id?: string }) {
    const full: MessageRow = {
      ...row,
      id: row.id ?? randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.messages.push(full);
    return full;
  }

  listMessages(officeId: string, caseId: string) {
    return this.messages.filter(
      (m) => m.officeId === officeId && m.caseId === caseId,
    );
  }

  takeover(officeId: string, caseId: string, actor: string) {
    const row = this.loadCase(officeId, caseId);
    if (!row) return null;
    row.takenOverBy = actor;
    return row;
  }

  markDisclosure(officeId: string, caseId: string) {
    const row = this.loadCase(officeId, caseId);
    if (row) row.disclosureShownAt = new Date().toISOString();
  }

  createInternalTask(args: {
    id: string;
    officeId: string;
    caseId?: string;
    title: string;
  }): InternalTaskRow {
    const row: InternalTaskRow = {
      id: args.id,
      officeId: args.officeId,
      caseId: args.caseId,
      title: args.title,
      status: "open",
      createdAt: new Date().toISOString(),
    };
    this.internalTasks.push(row);
    return row;
  }
}

export const store = new ProtoStore();
