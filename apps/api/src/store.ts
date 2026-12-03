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
  providerMessageId?: string;
  createdAt: string;
};

export type EmployeeConfig = {
  name: string;
  jobScope: string;
  avatarInitial: string;
  status: "on_duty" | "needs_sync" | "paused";
  channels: {
    portal: "connected" | "disconnected";
    sms: "stub" | "sandbox" | "connected" | "disconnected";
    email: "stub" | "mailpit" | "connected" | "disconnected";
    whatsapp: "stub" | "sandbox" | "connected" | "disconnected";
  };
};

export type KbSourceState = {
  id: string;
  filename: string;
  /** KnowledgeSource type when registered (upload|url|confluence|…). */
  type?: string;
  status: "healthy" | "failed" | "syncing";
  chunkCount: number;
  syncedAt: string | null;
  lastJob: { indexed: number; errors: number; durationMs: number } | null;
  previewCitation: {
    title: string;
    section: string;
    excerpt: string;
  };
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
  /** Dedupe: officeId|provider|providerMessageId */
  seenProviderMessages = new Set<string>();
  employee: EmployeeConfig;
  kb: KbSourceState;

  constructor() {
    const officeId = process.env.DEMO_OFFICE_ID ?? "11111111-1111-4111-8111-111111111111";
    const tenantId = process.env.DEMO_TENANT_ID ?? "22222222-2222-4222-8222-222222222222";
    const employeeId =
      process.env.DEMO_EMPLOYEE_ID ?? "33333333-3333-4333-8333-333333333333";
    const employeeName = process.env.DEMO_EMPLOYEE_NAME ?? "Alex";
    this.demo = {
      tenantId,
      officeId,
      employeeId,
      employeeName,
    };
    this.employee = {
      name: employeeName,
      jobScope:
        "Answer from the office handbook. Refuse if unknown. Escalate on request.",
      avatarInitial: employeeName.slice(0, 1).toUpperCase(),
      status: "on_duty",
      channels: {
        portal: "connected",
        sms: "stub",
        email: "stub",
        whatsapp: "stub",
      },
    };
    this.kb = {
      id: "src-handbook-1",
      filename: "handbook-v2.pdf",
      status: "healthy",
      chunkCount: 4,
      syncedAt: new Date().toISOString(),
      lastJob: { indexed: 4, errors: 0, durationMs: 120 },
      previewCitation: {
        title: "Office Handbook",
        section: "§hours",
        excerpt:
          "Our office hours are Monday to Friday, 9:00 AM to 5:00 PM Australia/Sydney.",
      },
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
    // Reuse open case for same customer+channel when possible
    for (const row of this.cases.values()) {
      if (
        row.officeId === args.officeId &&
        row.customerRef === args.customerRef &&
        row.channel === args.channel &&
        !row.takenOverBy
      ) {
        return row;
      }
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

  listCases(officeId: string) {
    return [...this.cases.values()].filter((c) => c.officeId === officeId);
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

  /**
   * Idempotent ingest key: (office_id, provider, provider_message_id).
   * Returns true if this is the first time we see the key.
   */
  claimProviderMessage(
    officeId: string,
    provider: string,
    providerMessageId: string | undefined,
  ): boolean {
    if (!providerMessageId) return true;
    const key = `${officeId}|${provider}|${providerMessageId}`;
    if (this.seenProviderMessages.has(key)) return false;
    this.seenProviderMessages.add(key);
    return true;
  }

  takeover(officeId: string, caseId: string, actor: string) {
    const row = this.loadCase(officeId, caseId);
    if (!row) return null;
    row.takenOverBy = actor;
    this.employee.status = "paused";
    return row;
  }

  release(officeId: string, caseId: string) {
    const row = this.loadCase(officeId, caseId);
    if (!row) return null;
    row.takenOverBy = null;
    this.employee.status = "on_duty";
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

  updateEmployee(patch: Partial<Pick<EmployeeConfig, "name" | "jobScope">>) {
    if (patch.name) {
      this.employee.name = patch.name;
      this.employee.avatarInitial = patch.name.slice(0, 1).toUpperCase();
      this.demo.employeeName = patch.name;
    }
    if (patch.jobScope) this.employee.jobScope = patch.jobScope;
    return this.employee;
  }

  connectChannel(
    type: keyof EmployeeConfig["channels"],
    status?: EmployeeConfig["channels"][keyof EmployeeConfig["channels"]],
  ) {
    if (type === "portal") {
      this.employee.channels.portal = "connected";
    } else if (type === "sms") {
      this.employee.channels.sms =
        (status as EmployeeConfig["channels"]["sms"] | undefined) ?? "stub";
    } else if (type === "email") {
      this.employee.channels.email =
        (status as EmployeeConfig["channels"]["email"] | undefined) ?? "stub";
    } else {
      this.employee.channels.whatsapp =
        (status as EmployeeConfig["channels"]["whatsapp"] | undefined) ??
        "stub";
    }
    return this.employee;
  }

  markSynced() {
    const started = Date.now();
    this.kb.status = "healthy";
    this.kb.syncedAt = new Date().toISOString();
    this.kb.lastJob = {
      indexed: this.kb.chunkCount,
      errors: 0,
      durationMs: Math.max(80, Date.now() - started + 80),
    };
    this.employee.status = "on_duty";
    return this.kb;
  }
}

export const store = new ProtoStore();
