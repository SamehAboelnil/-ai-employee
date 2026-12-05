import { randomUUID } from "node:crypto";
import type {
  CreateOfficeWorkflow,
  OfficeWorkflow,
  PolicyDraft,
  UpdateOfficeWorkflow,
} from "@ai-employee/foundation-contracts";
import type {
  CaseRow,
  DemoOffice,
  EmployeeConfig,
  InternalTaskRow,
  KbSourceState,
  MessageRow,
  RuntimeStore,
} from "./store-types.js";
import {
  defaultEmployee,
  defaultKb,
  demoIdsFromEnv,
} from "./store-types.js";
import { demoWorkflowCreates, materializeWorkflow } from "./workflow-seed.js";

/** In-memory runtime when DATABASE_URL is unset (CI / no Compose). */
export class MemoryRuntimeStore implements RuntimeStore {
  readonly mode = "memory" as const;
  demo: DemoOffice;
  cases = new Map<string, CaseRow>();
  messages: MessageRow[] = [];
  internalTasks: InternalTaskRow[] = [];
  policyDrafts = new Map<string, PolicyDraft>();
  workflows = new Map<string, OfficeWorkflow>();
  /** Dedupe: officeId|provider|providerMessageId */
  seenProviderMessages = new Set<string>();
  employee: EmployeeConfig;
  kb: KbSourceState;

  constructor() {
    this.demo = demoIdsFromEnv();
    this.employee = defaultEmployee(this.demo.employeeName);
    this.kb = defaultKb();
  }

  async ready(): Promise<void> {
    await this.ensureDemoWorkflows(this.demo.officeId);
  }

  async getOrCreateCase(args: {
    officeId: string;
    caseId?: string;
    customerRef: string;
    channel: string;
  }): Promise<CaseRow> {
    if (args.caseId) {
      const existing = this.cases.get(args.caseId);
      if (existing) return existing;
    }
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
    const row: CaseRow = {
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

  async loadCase(officeId: string, caseId: string): Promise<CaseRow | null> {
    const row = this.cases.get(caseId);
    if (!row || row.officeId !== officeId) return null;
    return row;
  }

  async listCases(officeId: string): Promise<CaseRow[]> {
    return [...this.cases.values()].filter((c) => c.officeId === officeId);
  }

  async addMessage(
    row: Omit<MessageRow, "id" | "createdAt"> & { id?: string },
  ): Promise<MessageRow> {
    const full: MessageRow = {
      ...row,
      id: row.id ?? randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.messages.push(full);
    return full;
  }

  async listMessages(officeId: string, caseId: string): Promise<MessageRow[]> {
    return this.messages.filter(
      (m) => m.officeId === officeId && m.caseId === caseId,
    );
  }

  async claimProviderMessage(
    officeId: string,
    provider: string,
    providerMessageId: string | undefined,
  ): Promise<boolean> {
    if (!providerMessageId) return true;
    const key = `${officeId}|${provider}|${providerMessageId}`;
    if (this.seenProviderMessages.has(key)) return false;
    this.seenProviderMessages.add(key);
    return true;
  }

  async takeover(
    officeId: string,
    caseId: string,
    actor: string,
  ): Promise<CaseRow | null> {
    const row = await this.loadCase(officeId, caseId);
    if (!row) return null;
    row.takenOverBy = actor;
    this.employee.status = "paused";
    return row;
  }

  async release(officeId: string, caseId: string): Promise<CaseRow | null> {
    const row = await this.loadCase(officeId, caseId);
    if (!row) return null;
    row.takenOverBy = null;
    this.employee.status = "on_duty";
    return row;
  }

  async markDisclosure(officeId: string, caseId: string): Promise<void> {
    const row = await this.loadCase(officeId, caseId);
    if (row) row.disclosureShownAt = new Date().toISOString();
  }

  async createInternalTask(args: {
    id: string;
    officeId: string;
    caseId?: string;
    title: string;
  }): Promise<InternalTaskRow> {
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

  async updateEmployee(
    patch: Partial<
      Pick<
        EmployeeConfig,
        "name" | "jobScope" | "packId" | "emptyRetrievePolicy"
      >
    >,
  ): Promise<EmployeeConfig> {
    if (patch.name) {
      this.employee.name = patch.name;
      this.employee.avatarInitial = patch.name.slice(0, 1).toUpperCase();
      this.demo.employeeName = patch.name;
    }
    if (patch.jobScope) this.employee.jobScope = patch.jobScope;
    if (patch.packId !== undefined) this.employee.packId = patch.packId;
    if (patch.emptyRetrievePolicy !== undefined) {
      this.employee.emptyRetrievePolicy = patch.emptyRetrievePolicy;
    }
    return this.employee;
  }

  async offboardOffice(officeId: string): Promise<{
    cleared: {
      cases: number;
      messages: number;
      policyDrafts: number;
      channelBindings: number;
      knowledgeSources: number;
    };
  }> {
    const caseIds = [...this.cases.values()]
      .filter((c) => c.officeId === officeId)
      .map((c) => c.id);
    for (const id of caseIds) this.cases.delete(id);
    const beforeMsg = this.messages.length;
    this.messages = this.messages.filter((m) => m.officeId !== officeId);
    const draftIds = [...this.policyDrafts.values()]
      .filter((d) => d.officeId === officeId)
      .map((d) => d.id);
    for (const id of draftIds) this.policyDrafts.delete(id);
    for (const [id, wf] of this.workflows) {
      if (wf.officeId === officeId) this.workflows.delete(id);
    }
    this.internalTasks = this.internalTasks.filter(
      (t) => t.officeId !== officeId,
    );
    // Channel hire chrome resets to disconnected stubs for this demo office.
    if (officeId === this.demo.officeId) {
      this.employee.channels = {
        portal: "disconnected",
        sms: "stub",
        email: "stub",
        whatsapp: "stub",
      };
      this.kb = {
        ...this.kb,
        status: "failed",
        chunkCount: 0,
        syncedAt: null,
        lastJob: null,
      };
    }
    return {
      cleared: {
        cases: caseIds.length,
        messages: beforeMsg - this.messages.length,
        policyDrafts: draftIds.length,
        channelBindings: officeId === this.demo.officeId ? 4 : 0,
        knowledgeSources: officeId === this.demo.officeId ? 1 : 0,
      },
    };
  }

  async connectChannel(
    type: keyof EmployeeConfig["channels"],
    status?: EmployeeConfig["channels"][keyof EmployeeConfig["channels"]],
  ): Promise<EmployeeConfig> {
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

  async markSynced(): Promise<KbSourceState> {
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

  async createPolicyDraft(
    draft: Omit<PolicyDraft, "id" | "createdAt" | "status"> & {
      id?: string;
      status?: PolicyDraft["status"];
      createdAt?: string;
    },
  ): Promise<PolicyDraft> {
    const row: PolicyDraft = {
      ...draft,
      kind: draft.kind ?? "kb_article",
      id: draft.id ?? randomUUID(),
      status: draft.status ?? "draft",
      createdAt: draft.createdAt ?? new Date().toISOString(),
    };
    this.policyDrafts.set(row.id, row);
    return row;
  }

  async listPolicyDrafts(
    officeId: string,
    opts?: { status?: PolicyDraft["status"] },
  ): Promise<PolicyDraft[]> {
    return [...this.policyDrafts.values()]
      .filter(
        (d) =>
          d.officeId === officeId &&
          (opts?.status ? d.status === opts.status : true),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getPolicyDraft(
    officeId: string,
    draftId: string,
  ): Promise<PolicyDraft | null> {
    const row = this.policyDrafts.get(draftId);
    if (!row || row.officeId !== officeId) return null;
    return row;
  }

  async updatePolicyDraft(
    officeId: string,
    draftId: string,
    patch: Partial<
      Pick<
        PolicyDraft,
        | "status"
        | "approvedBy"
        | "approvedAt"
        | "syncedAt"
        | "knowledgeSourceId"
        | "title"
        | "body"
        | "rejectedBy"
        | "rejectedAt"
      >
    >,
  ): Promise<PolicyDraft | null> {
    const row = await this.getPolicyDraft(officeId, draftId);
    if (!row) return null;
    const next = { ...row, ...patch };
    this.policyDrafts.set(draftId, next);
    return next;
  }

  async listWorkflows(officeId: string): Promise<OfficeWorkflow[]> {
    return [...this.workflows.values()]
      .filter((w) => w.officeId === officeId)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async getWorkflow(
    officeId: string,
    workflowId: string,
  ): Promise<OfficeWorkflow | null> {
    const row = this.workflows.get(workflowId);
    if (!row || row.officeId !== officeId) return null;
    return row;
  }

  async createWorkflow(
    officeId: string,
    input: CreateOfficeWorkflow,
  ): Promise<OfficeWorkflow> {
    const row = materializeWorkflow(officeId, input);
    this.workflows.set(row.id, row);
    return row;
  }

  async updateWorkflow(
    officeId: string,
    workflowId: string,
    patch: UpdateOfficeWorkflow,
  ): Promise<OfficeWorkflow | null> {
    const row = await this.getWorkflow(officeId, workflowId);
    if (!row) return null;
    const next: OfficeWorkflow = {
      ...row,
      name: patch.name ?? row.name,
      description:
        patch.description === null
          ? undefined
          : (patch.description ?? row.description),
      enabled: patch.enabled ?? row.enabled,
      trigger: patch.trigger ?? row.trigger,
      steps: patch.steps ?? row.steps,
      guardrails:
        patch.guardrails === null
          ? undefined
          : (patch.guardrails ?? row.guardrails),
      bindToPackId:
        patch.bindToPackId !== undefined
          ? patch.bindToPackId
          : row.bindToPackId,
      updatedAt: new Date().toISOString(),
    };
    this.workflows.set(workflowId, next);
    return next;
  }

  async deleteWorkflow(officeId: string, workflowId: string): Promise<boolean> {
    const row = await this.getWorkflow(officeId, workflowId);
    if (!row) return false;
    this.workflows.delete(workflowId);
    return true;
  }

  async ensureDemoWorkflows(officeId: string): Promise<void> {
    const existing = await this.listWorkflows(officeId);
    if (existing.length > 0) return;
    for (const create of demoWorkflowCreates()) {
      await this.createWorkflow(officeId, create);
    }
  }
}
