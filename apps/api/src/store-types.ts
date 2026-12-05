import type { CaseState } from "@ai-employee/foundation-agent";
import type {
  CreateOfficeWorkflow,
  OfficeWorkflow,
  PolicyDraft,
  UpdateOfficeWorkflow,
} from "@ai-employee/foundation-contracts";

export type MessageRow = {
  id: string;
  caseId: string;
  officeId: string;
  direction: "inbound" | "outbound";
  channel: string;
  body: string;
  actor: string;
  provider?: string;
  providerMessageId?: string;
  createdAt: string;
};

export type EmptyRetrievePolicy = "refuse" | "escalate";

export type EmployeeConfig = {
  name: string;
  jobScope: string;
  /** Selected vertical pack id; null = Foundation handbook-only hire. */
  packId: string | null;
  /**
   * Empty-KB chat policy (Hire knob). When unset, process env
   * `AGENT_EMPTY_RETRIEVE_POLICY` is the fallback default only.
   */
  emptyRetrievePolicy?: EmptyRetrievePolicy;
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

export type CaseRow = CaseState & { lastInbound?: string };

export type PersistenceMode = "memory" | "postgres";

/**
 * Runtime Case/Session + office/employee surface.
 * Postgres when DATABASE_URL is set; in-memory fallback otherwise.
 */
export interface RuntimeStore {
  readonly mode: PersistenceMode;
  demo: DemoOffice;
  employee: EmployeeConfig;
  kb: KbSourceState;

  ready(): Promise<void>;

  getOrCreateCase(args: {
    officeId: string;
    caseId?: string;
    customerRef: string;
    channel: string;
  }): Promise<CaseRow>;

  loadCase(officeId: string, caseId: string): Promise<CaseRow | null>;
  listCases(officeId: string): Promise<CaseRow[]>;

  addMessage(
    row: Omit<MessageRow, "id" | "createdAt"> & { id?: string },
  ): Promise<MessageRow>;
  listMessages(officeId: string, caseId: string): Promise<MessageRow[]>;

  /**
   * Idempotent ingest key: (office_id, provider, provider_message_id).
   * Returns true if this is the first time we see the key.
   */
  claimProviderMessage(
    officeId: string,
    provider: string,
    providerMessageId: string | undefined,
  ): Promise<boolean>;

  takeover(
    officeId: string,
    caseId: string,
    actor: string,
  ): Promise<CaseRow | null>;
  release(officeId: string, caseId: string): Promise<CaseRow | null>;
  markDisclosure(officeId: string, caseId: string): Promise<void>;

  createInternalTask(args: {
    id: string;
    officeId: string;
    caseId?: string;
    title: string;
  }): Promise<InternalTaskRow>;

  updateEmployee(
    patch: Partial<
      Pick<
        EmployeeConfig,
        "name" | "jobScope" | "packId" | "emptyRetrievePolicy"
      >
    >,
  ): Promise<EmployeeConfig>;

  connectChannel(
    type: keyof EmployeeConfig["channels"],
    status?: EmployeeConfig["channels"][keyof EmployeeConfig["channels"]],
  ): Promise<EmployeeConfig>;

  markSynced(): Promise<KbSourceState>;

  /**
   * TrustPlane offboard stub — clear office runtime data (cases, messages,
   * drafts, channel bindings, mirrored KB). Audit/activity may remain as
   * evidence; emits caller-side `office.offboarded`.
   */
  offboardOffice(officeId: string): Promise<{
    cleared: {
      cases: number;
      messages: number;
      policyDrafts: number;
      channelBindings: number;
      knowledgeSources: number;
    };
  }>;

  /**
   * Boss HITL → KB draft store.
   * Memory mode: in-process Map. Postgres mode: durable `policy_drafts` table.
   * Drafts are never knowledge until approve + sync.
   */
  createPolicyDraft(
    draft: Omit<PolicyDraft, "id" | "createdAt" | "status"> & {
      id?: string;
      status?: PolicyDraft["status"];
      createdAt?: string;
    },
  ): Promise<PolicyDraft>;
  listPolicyDrafts(
    officeId: string,
    opts?: { status?: PolicyDraft["status"] },
  ): Promise<PolicyDraft[]>;
  getPolicyDraft(
    officeId: string,
    draftId: string,
  ): Promise<PolicyDraft | null>;
  updatePolicyDraft(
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
  ): Promise<PolicyDraft | null>;

  /** Office-bound configurable workflows (Admin playbooks). */
  listWorkflows(officeId: string): Promise<OfficeWorkflow[]>;
  getWorkflow(
    officeId: string,
    workflowId: string,
  ): Promise<OfficeWorkflow | null>;
  createWorkflow(
    officeId: string,
    input: CreateOfficeWorkflow,
  ): Promise<OfficeWorkflow>;
  updateWorkflow(
    officeId: string,
    workflowId: string,
    patch: UpdateOfficeWorkflow,
  ): Promise<OfficeWorkflow | null>;
  deleteWorkflow(officeId: string, workflowId: string): Promise<boolean>;
  /** Seed demo templates once per office when empty (idempotent). */
  ensureDemoWorkflows?(officeId: string): Promise<void>;
}

export function demoIdsFromEnv(env: NodeJS.ProcessEnv = process.env): DemoOffice {
  return {
    officeId: env.DEMO_OFFICE_ID ?? "11111111-1111-4111-8111-111111111111",
    tenantId: env.DEMO_TENANT_ID ?? "22222222-2222-4222-8222-222222222222",
    employeeId: env.DEMO_EMPLOYEE_ID ?? "33333333-3333-4333-8333-333333333333",
    employeeName: env.DEMO_EMPLOYEE_NAME ?? "Alex",
  };
}

export function envEmptyRetrieveFallback(
  env: NodeJS.ProcessEnv = process.env,
): EmptyRetrievePolicy {
  return env.AGENT_EMPTY_RETRIEVE_POLICY === "escalate" ? "escalate" : "refuse";
}

export function defaultEmployee(name: string): EmployeeConfig {
  return {
    name,
    jobScope:
      "Answer from the office handbook. Refuse if unknown. Escalate on request.",
    packId: null,
    // Leave unset so process env remains the fallback until Hire persists a value.
    emptyRetrievePolicy: undefined,
    avatarInitial: name.slice(0, 1).toUpperCase(),
    status: "on_duty",
    channels: {
      portal: "connected",
      sms: "stub",
      email: "stub",
      whatsapp: "stub",
    },
  };
}

export function defaultKb(): KbSourceState {
  return {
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

/**
 * Resolve Case/Session store backend.
 * Postgres when DATABASE_URL is set (unless RUNTIME_STORE=memory).
 */
export function resolveRuntimeStoreMode(
  env: NodeJS.ProcessEnv = process.env,
): PersistenceMode {
  const override = env.RUNTIME_STORE?.toLowerCase();
  if (override === "memory") return "memory";
  if (override === "postgres") return "postgres";
  return env.DATABASE_URL?.trim() ? "postgres" : "memory";
}
