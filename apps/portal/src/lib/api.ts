const DEFAULT_OFFICE =
  process.env.NEXT_PUBLIC_DEMO_OFFICE_ID ??
  "11111111-1111-4111-8111-111111111111";

export const DEMO_OFFICE_ID = DEFAULT_OFFICE;
export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:3001";

export type PortalRole = "customer" | "admin" | "ops";

export type Citation = {
  chunkId: string;
  title: string;
  excerpt: string;
  score: number;
  anchor?: string;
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
  avatarInitial: string;
  status: "on_duty" | "needs_sync" | "paused";
  channels: {
    portal: string;
    sms: string;
    email: string;
    whatsapp: string;
  };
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

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

export async function postChat(args: {
  message: string;
  caseId?: string;
  customerRef?: string;
}): Promise<ChatResult> {
  return json(
    await fetch(`${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    }),
  );
}

export async function fetchEmployee(): Promise<Employee> {
  return json(
    await fetch(`${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/employee`),
  );
}

export async function saveEmployee(body: {
  name?: string;
  jobScope?: string;
}): Promise<{ ok: boolean; employee: Employee }> {
  return json(
    await fetch(`${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/employee`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export async function connectChannel(type: string) {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/channels/${type}/connect`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    ),
  );
}

export async function fetchKbSources(): Promise<{
  sources: KbSource[];
  drivers?: string[];
}> {
  return json(
    await fetch(`${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/knowledge/sources`),
  );
}

export async function syncKb(id: string): Promise<{ ok: boolean; source: KbSource }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/knowledge/sources/${id}/sync`,
      { method: "POST" },
    ),
  );
}

export async function registerKbSource(body: {
  type: "upload" | "url" | "confluence";
  config: Record<string, unknown>;
}): Promise<{ id: string; type: string; status: string }> {
  return json(
    await fetch(`${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/knowledge/sources`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export async function listCases(): Promise<{
  cases: {
    id: string;
    channel: string;
    customerRef: string;
    takenOverBy: string | null;
    messageCount: number;
  }[];
}> {
  return json(await fetch(`${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases`));
}

export async function fetchCase(caseId: string): Promise<CaseDetail> {
  return json(
    await fetch(`${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}`),
  );
}

export async function fetchActivity(
  caseId: string,
): Promise<{ events: ActivityEvent[] }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/activity`,
    ),
  );
}

export async function fetchAudit(
  caseId: string,
): Promise<{ events: AuditEvent[] }> {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/audit`,
    ),
  );
}

export async function takeover(caseId: string, actor = "ops") {
  return json(
    await fetch(
      `${API_BASE}/v1/offices/${DEMO_OFFICE_ID}/cases/${caseId}/takeover`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actor }),
      },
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
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body, actor }),
      },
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
