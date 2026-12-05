import { authHeaders, type PortalRole } from "@/lib/auth";

const DEFAULT_OFFICE =
  process.env.NEXT_PUBLIC_DEMO_OFFICE_ID ??
  "11111111-1111-4111-8111-111111111111";

export const DEMO_OFFICE_ID = DEFAULT_OFFICE;
export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:3001";

export type { PortalRole };

export type Citation = {
  chunkId: string;
  title: string;
  excerpt: string;
  score: number;
  anchor?: string;
  /** Knowledge last-sync (ISO) — Chat drawer shows Australia/Sydney. */
  syncedAt?: string;
};

export type ChatResult = {
  caseId: string;
  turnId: string;
  outcome: string;
  reply: string;
  citations: Citation[];
  activity: { type: string; statusLine?: string }[];
};

export type ActivityEvent = {
  id?: string;
  type: string;
  statusLine?: string;
  turnId?: string;
  payload?: Record<string, unknown>;
  createdAt?: string;
};

export type AuditEvent = {
  id?: string;
  type: string;
  actor: string;
  payload?: Record<string, unknown>;
  createdAt?: string;
  caseId?: string;
};

export type CaseDetail = {
  case: {
    id: string;
    channel: string;
    customerRef: string;
    takenOverBy?: string | null;
  };
  messages: {
    id: string;
    direction: "inbound" | "outbound";
    body: string;
    actor: string;
    channel: string;
    createdAt: string;
  }[];
  employee: string;
};

export type Employee = {
  id: string;
  name: string;
  jobScope: string;
  packId: string | null;
  /** Empty-KB refuse vs escalate — Hire knob (env fallback when unset). */
  emptyRetrievePolicy?: "refuse" | "escalate";
  avatarInitial: string;
  status: "on_duty" | "needs_sync" | "paused";
  channels: {
    portal: string;
    sms: string;
    email: string;
    whatsapp: string;
  };
};

/** Closed HITL release resolution outcomes (AE-63). */
export type HitlReleaseResolution =
  | "resolved_customer"
  | "approved_spend"
  | "declined_spend"
  | "handed_back"
  | "policy_promoted"
  | "other";

/** Hire-safe pack summary from API registry (no connector secrets). */
export type PackHireView = {
  id: string;
  name: string;
  enabled: boolean;
  description: string;
  defaultJobScope: string;
  tools: { name: string; description: string }[];
};

export type KbSource = {
  id: string;
  filename: string;
  type?: string;
  status: string;
  chunkCount: number;
  syncedAt: string | null;
  lastJob: { indexed: number; errors: number; durationMs: number } | null;
  previewCitation: { title: string; section: string; excerpt: string };
};

/** Office health aggregate (green/orange/red) — admin/ops. */
export type OfficeHealthTone = "green" | "orange" | "red";

export type OfficeHealthCheck = {
  id: "runtime" | "channels" | "knowledge" | "agent";
  tone: OfficeHealthTone;
  label: string;
  detail: string;
};

export type OfficeHealth = {
  officeId: string;
  overall: OfficeHealthTone;
  summary: string;
  checks: OfficeHealthCheck[];
  evaluatedAt: string;
  policy: {
    kbLagMs: number;
    agentFreshMs: number;
    agentStaleMs: number;
  };
};

/** Thin escalation / performance rollup (AE-61). */
export type OfficeMetrics = {
  officeId: string;
  evaluatedAt: string;
  windowStart: string | null;
  openEscalationSlaMs: number;
  totals: {
    grounded: number;
    refused: number;
    escalated: number;
    answerTurns: number;
    hitlTakeovers: number;
    casesWithTraffic: number;
    casesWithHitl: number;
  };
  rates: {
    citeRate: number | null;
    refuseRate: number | null;
    softEscalateRate: number | null;
    hitlRate: number | null;
    spendCapPauseRate: number | null;
    hardshipStopRate: number | null;
    escalateToPolicyRate: number | null;
  };
  openEscalations: number;
  hitlTiming: {
    timeToHitlMsP50: number | null;
    timeInHitlMsP50: number | null;
    timeToHitlSamples: number;
    timeInHitlSamples: number;
  };
  releaseResolutions?: Record<string, number>;
};

export type CaseHitlTiming = {
  timeToHitlMs: number | null;
  timeInHitlMs: number | null;
  softEscalateAt: string | null;
  takeoverAt: string | null;
  releaseAt: string | null;
  takeoverReason: string | null;
};

/** Active role for API calls — set by PortalShell via setApiRole. */
let activeRole: PortalRole = "customer";

export function setApiRole(role: PortalRole): void {
  activeRole = role;
}

export function getApiRole(): PortalRole {
  return activeRole;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

function withAuth(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  for (const [k, v] of Object.entries(authHeaders(activeRole))) {
    headers.set(k, v);
  }
  return { ...init, headers };
}

export async function postChat(args: {
  message: string;
  caseId?: string;
  customerRef?: string;
}): Promise<ChatResult> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/chat`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(args),
      }),
    ),
  );
}

export async function fetchEmployee(): Promise<Employee> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/employee`,
      withAuth(),
    ),
  );
}

/** Presence + live-window narrative (AE-68). Soft labels for customer role. */
export type PresenceState = "working" | "idle" | "paused";

export type PresenceWindowRow = {
  id?: string;
  type: string;
  label: string;
  at?: string;
};

export type PresenceActiveCase = {
  id: string;
  channel: string;
  customerRef: string;
  persona: string | null;
  title: string;
  takenOverBy: string | null;
  takenOverByLabel: string | null;
};

export type EmployeePresence = {
  employee: {
    id: string;
    name: string;
    avatarInitial: string;
    status: Employee["status"];
  };
  presence: PresenceState;
  statusLine: string;
  activeCaseId: string | null;
  /** Case used for derivation — id/title/channel/persona + HITL human when known. */
  activeCase?: PresenceActiveCase | null;
  window: PresenceWindowRow[];
  source: "live" | "mock_idle";
  evaluatedAt: string;
};

export async function fetchEmployeePresence(args?: {
  caseId?: string;
}): Promise<EmployeePresence> {
  const q = args?.caseId
    ? `?caseId=${encodeURIComponent(args.caseId)}`
    : "";
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/employee/presence${q}`,
      withAuth(),
    ),
  );
}

export async function fetchOfficeHealth(): Promise<{ health: OfficeHealth }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/health`,
      withAuth(),
    ),
  );
}

export async function fetchOfficeMetrics(): Promise<{ metrics: OfficeMetrics }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/metrics`,
      withAuth(),
    ),
  );
}

/** Map aggregate tone → existing portal status-dot data-tone. */
export function officeHealthTone(
  tone: OfficeHealthTone | undefined,
): "ok" | "warn" | "danger" | undefined {
  if (tone === "green") return "ok";
  if (tone === "orange") return "warn";
  if (tone === "red") return "danger";
  return undefined;
}

export async function saveEmployee(body: {
  name?: string;
  jobScope?: string;
  packId?: string | null;
  emptyRetrievePolicy?: "refuse" | "escalate";
}): Promise<{ ok: boolean; employee: Employee }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/employee`,
      withAuth({
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    ),
  );
}

export async function fetchPacks(): Promise<{ packs: PackHireView[] }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/packs`,
      withAuth(),
    ),
  );
}

export async function connectChannel(type: string) {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/channels/${type}/connect`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    ),
  );
}

export async function fetchKbSources(): Promise<{
  sources: KbSource[];
  drivers?: string[];
}> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/knowledge/sources`,
      withAuth(),
    ),
  );
}

export async function syncKb(id: string): Promise<{ ok: boolean; source: KbSource }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/knowledge/sources/${id}/sync`,
      withAuth({ method: "POST" }),
    ),
  );
}

export async function registerKbSource(body: {
  type: "upload" | "url" | "confluence" | "google_drive";
  config: Record<string, unknown>;
}): Promise<{ id: string; type: string; status: string }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/knowledge/sources`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    ),
  );
}

export async function listCases(): Promise<{
  cases: {
    id: string;
    channel: string;
    customerRef: string;
    takenOverBy: string | null;
    takenOverByLabel?: string | null;
    persona?: string | null;
    title?: string;
    messageCount: number;
  }[];
}> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases`,
      withAuth(),
    ),
  );
}

export async function fetchCase(caseId: string): Promise<CaseDetail> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}`,
      withAuth(),
    ),
  );
}

export async function fetchActivity(
  caseId: string,
): Promise<{ events: ActivityEvent[] }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/activity`,
      withAuth(),
    ),
  );
}

/**
 * Subscribe to Live agent activity via SSE (fetch stream + auth headers).
 * Falls back to caller-owned polling if the stream cannot start.
 */
export function subscribeActivityStream(
  caseId: string,
  handlers: {
    onSnapshot: (events: ActivityEvent[]) => void;
    onEvent?: (event: ActivityEvent) => void;
    onError?: (err: unknown) => void;
  },
): () => void {
  const ac = new AbortController();
  const url = `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/activity/stream`;

  void (async () => {
    try {
      const res = await fetch(
        url,
        withAuth({
          signal: ac.signal,
          headers: { Accept: "text/event-stream" },
        }),
      );
      if (!res.ok || !res.body) {
        throw new Error(`sse_http_${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const lines = chunk.split("\n");
          let eventName = "message";
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (!dataLines.length) continue;
          let payload: unknown;
          try {
            payload = JSON.parse(dataLines.join("\n"));
          } catch {
            continue;
          }
          if (eventName === "snapshot") {
            const events =
              payload &&
              typeof payload === "object" &&
              Array.isArray((payload as { events?: unknown }).events)
                ? ((payload as { events: ActivityEvent[] }).events)
                : [];
            handlers.onSnapshot(events);
          } else if (eventName === "activity") {
            const event =
              payload &&
              typeof payload === "object" &&
              (payload as { event?: ActivityEvent }).event
                ? (payload as { event: ActivityEvent }).event
                : null;
            if (event) handlers.onEvent?.(event);
          } else if (eventName === "error") {
            handlers.onError?.(payload);
          }
        }
      }
    } catch (err) {
      if (ac.signal.aborted) return;
      handlers.onError?.(err);
    }
  })();

  return () => ac.abort();
}

export async function fetchAudit(
  caseId: string,
): Promise<{ events: AuditEvent[]; hitlTiming?: CaseHitlTiming }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/audit`,
      withAuth(),
    ),
  );
}

export async function requestEscalate(
  caseId: string,
  message?: string,
): Promise<ChatResult> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/request-escalate`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          message ? { message } : { message: "Please escalate to a human." },
        ),
      }),
    ),
  );
}

export async function takeover(
  caseId: string,
  actor = "ops",
  reason = "boss_manual",
) {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/takeover`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actor, reason }),
      }),
    ),
  );
}

export async function releaseCase(
  caseId: string,
  actor = "ops",
  resolution?: HitlReleaseResolution,
) {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/release`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          actor,
          ...(resolution ? { resolution } : {}),
        }),
      }),
    ),
  );
}

export async function sendHumanMessage(
  caseId: string,
  body: string,
  actor = "ops",
) {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/messages`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body, actor }),
      }),
    ),
  );
}

/** Boss HITL reply promoted to a KB policy draft (not knowledge until approve). */
export type PolicyDraft = {
  id: string;
  officeId: string;
  caseId: string;
  messageId: string;
  kind: "kb_article";
  title: string;
  body: string;
  status: "draft" | "approved" | "synced" | "rejected";
  createdBy: string;
  createdAt: string;
  approvedBy?: string;
  approvedAt?: string;
  syncedAt?: string;
  knowledgeSourceId?: string;
  rejectedBy?: string;
  rejectedAt?: string;
};

export async function createPolicyDraft(args: {
  caseId: string;
  messageId: string;
  title?: string;
}): Promise<{ ok: boolean; draft: PolicyDraft; deduped?: boolean }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/policy-drafts`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(args),
      }),
    ),
  );
}

export async function listPolicyDrafts(status?: PolicyDraft["status"]): Promise<{
  drafts: PolicyDraft[];
}> {
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/policy-drafts${q}`,
      withAuth(),
    ),
  );
}

export async function updatePolicyDraft(
  draftId: string,
  patch: { title?: string; body?: string },
): Promise<{ ok: boolean; draft: PolicyDraft }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/policy-drafts/${draftId}`,
      withAuth({
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      }),
    ),
  );
}

export async function rejectPolicyDraft(
  draftId: string,
  actor = "office-admin",
): Promise<{ ok: boolean; draft: PolicyDraft; deduped?: boolean }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/policy-drafts/${draftId}/reject`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actor }),
      }),
    ),
  );
}

export async function approvePolicyDraft(
  draftId: string,
  args?: { actor?: string; title?: string; body?: string },
): Promise<{
  ok: boolean;
  draft: PolicyDraft;
  source?: KbSource;
  deduped?: boolean;
}> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/policy-drafts/${draftId}/approve`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          actor: args?.actor ?? "office-admin",
          ...(args?.title !== undefined ? { title: args.title } : {}),
          ...(args?.body !== undefined ? { body: args.body } : {}),
        }),
      }),
    ),
  );
}

/** Office-bound configurable workflow (Admin playbooks). */
export type OfficeWorkflow = {
  id: string;
  officeId: string;
  name: string;
  description?: string;
  enabled: boolean;
  trigger: {
    kind: "intent_keyword" | "case_channel" | "empty_retrieve" | "after_hours";
    keywords?: string[];
    channels?: string[];
    timezone?: string;
    startHour?: number;
    endHour?: number;
  };
  steps: {
    id: string;
    type: string;
    body?: string;
    tool?: string;
    reason?: string;
    waitMinutes?: number;
    spendCapAud?: number;
    channelHint?: string;
  }[];
  guardrails?: {
    spendCapAud?: number;
    timezone?: string;
    startHour?: number;
    endHour?: number;
  };
  bindToPackId?: string | null;
  templateKey?: string;
  createdAt: string;
  updatedAt: string;
};

export type WorkflowTemplate = {
  key: string;
  name: string;
  description: string;
  source: string;
  bindToPackId?: string | null;
  trigger: OfficeWorkflow["trigger"];
  steps: OfficeWorkflow["steps"];
  enabledByDefault?: boolean;
};

export async function listWorkflows(): Promise<{ workflows: OfficeWorkflow[] }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/workflows`,
      withAuth(),
    ),
  );
}

export async function listWorkflowTemplates(): Promise<{
  templates: WorkflowTemplate[];
}> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/workflows/templates`,
      withAuth(),
    ),
  );
}

export async function createWorkflowFromTemplate(args: {
  templateKey: string;
  enabled?: boolean;
  name?: string;
}): Promise<{ ok: boolean; workflow: OfficeWorkflow }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/workflows`,
      withAuth({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(args),
      }),
    ),
  );
}

export async function updateWorkflow(
  workflowId: string,
  patch: {
    name?: string;
    description?: string | null;
    enabled?: boolean;
    trigger?: OfficeWorkflow["trigger"];
    steps?: OfficeWorkflow["steps"];
  },
): Promise<{ ok: boolean; workflow: OfficeWorkflow }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/workflows/${workflowId}`,
      withAuth({
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      }),
    ),
  );
}

export async function enableWorkflow(
  workflowId: string,
): Promise<{ ok: boolean; workflow: OfficeWorkflow }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/workflows/${workflowId}/enable`,
      withAuth({ method: "POST" }),
    ),
  );
}

export async function disableWorkflow(
  workflowId: string,
): Promise<{ ok: boolean; workflow: OfficeWorkflow }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/workflows/${workflowId}/disable`,
      withAuth({ method: "POST" }),
    ),
  );
}

export async function deleteWorkflow(
  workflowId: string,
): Promise<{ ok: boolean }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/workflows/${workflowId}`,
      withAuth({ method: "DELETE" }),
    ),
  );
}

/** Format ISO timestamp in Australia/Sydney (AEDT/AEST). */
export function formatAedt(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-AU", {
      timeZone: "Australia/Sydney",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
