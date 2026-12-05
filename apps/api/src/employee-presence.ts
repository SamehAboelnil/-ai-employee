/**
 * Derive employee presence + live-window rows from hire status + case activity.
 * Customers get soft labels; Boss/Ops keep Live activity vocabulary.
 */

export type PresenceState = "working" | "idle" | "paused";

export type PresenceActivityInput = {
  id?: string;
  type: string;
  statusLine?: string;
  createdAt?: string;
  payload?: Record<string, unknown>;
};

export type PresenceWindowRow = {
  id?: string;
  type: string;
  label: string;
  at?: string;
};

export type PresenceResult = {
  presence: PresenceState;
  statusLine: string;
  activeCaseId: string | null;
  window: PresenceWindowRow[];
  source: "live" | "mock_idle";
};

const WORKING_TYPES = new Set([
  "agent.retrieving",
  "tool.kb.retrieve",
  "tool.kb.cite",
  "agent.drafting",
  "agent.escalating",
]);

/** Soft customer-facing copy — no tool names. */
const CUSTOMER_LABELS: Record<string, string> = {
  "agent.listening": "Ready for your message",
  "agent.retrieving": "Checking the handbook…",
  "tool.kb.retrieve": "Checking the handbook…",
  "tool.kb.cite": "Finding sources…",
  "agent.drafting": "Writing a reply…",
  "agent.grounded": "Answered from the handbook",
  "agent.refused": "Couldn’t answer from the handbook",
  "agent.escalating": "Connecting you to a human…",
  "agent.paused": "Paused — a human has the case",
};

const WORKING_FRESH_MS = 45_000;

function softLabel(type: string, statusLine: string | undefined): string {
  return CUSTOMER_LABELS[type] ?? statusLine ?? "Working on your request…";
}

function opsLabel(event: PresenceActivityInput): string {
  const base = event.statusLine ?? event.type;
  const hits =
    event.payload && typeof event.payload.hits === "number"
      ? event.payload.hits
      : event.payload && "hits" in event.payload
        ? event.payload.hits
        : undefined;
  if (hits !== undefined) {
    return `${base} · hits=${String(hits)}`;
  }
  return base;
}

function isEscalatedPause(
  takenOverBy: string | null | undefined,
  events: PresenceActivityInput[],
): boolean {
  if (takenOverBy === "escalate-hitl") return true;
  const latestPause = [...events].reverse().find((e) => e.type === "agent.paused");
  const line = latestPause?.statusLine ?? "";
  return /escalat/i.test(line);
}

/**
 * Pure derivation — unit-tested without Fastify.
 */
export function deriveEmployeePresence(input: {
  role: "customer" | "office_admin" | "ops";
  employeeStatus: "on_duty" | "needs_sync" | "paused";
  takenOverBy?: string | null;
  activeCaseId: string | null;
  events: PresenceActivityInput[];
  /** Portal Chat turn in flight — forces Working. */
  chatInFlight?: boolean;
  nowMs?: number;
}): PresenceResult {
  const now = input.nowMs ?? Date.now();
  const soft = input.role === "customer";
  const events = input.events;
  const window = events.slice(-12).map((e) => ({
    id: e.id,
    type: e.type,
    label: soft ? softLabel(e.type, e.statusLine) : opsLabel(e),
    at: e.createdAt,
  }));

  const paused =
    Boolean(input.takenOverBy) ||
    input.employeeStatus === "paused" ||
    events.at(-1)?.type === "agent.paused";

  if (paused) {
    const escalated = isEscalatedPause(input.takenOverBy, events);
    const statusLine = soft
      ? escalated
        ? "Escalated — a human will take over"
        : "Paused — a human has the case"
      : escalated
        ? "Paused — escalated to human"
        : events.filter((e) => e.statusLine).at(-1)?.statusLine ??
          "Paused — human takeover";
    return {
      presence: "paused",
      statusLine,
      activeCaseId: input.activeCaseId,
      window,
      source: events.length ? "live" : "mock_idle",
    };
  }

  if (input.chatInFlight) {
    return {
      presence: "working",
      statusLine: soft ? "Checking the handbook…" : "Working — turn in flight",
      activeCaseId: input.activeCaseId,
      window,
      source: "live",
    };
  }

  const latest = events.at(-1);
  const latestAt = latest?.createdAt ? Date.parse(latest.createdAt) : NaN;
  const fresh =
    Number.isFinite(latestAt) && now - latestAt <= WORKING_FRESH_MS;

  const workingType = latest && WORKING_TYPES.has(latest.type);
  // Also treat a mid-turn sequence ending in retrieve/draft without grounded yet.
  const midTurn =
    workingType ||
    (fresh &&
      latest &&
      (latest.type === "agent.listening"
        ? false
        : WORKING_TYPES.has(latest.type)));

  if (midTurn && (workingType || fresh)) {
    const statusLine = soft
      ? softLabel(latest!.type, latest!.statusLine)
      : latest!.statusLine ?? "Working";
    return {
      presence: "working",
      statusLine,
      activeCaseId: input.activeCaseId,
      window,
      source: "live",
    };
  }

  if (input.employeeStatus === "needs_sync") {
    return {
      presence: "idle",
      statusLine: soft ? "Getting ready…" : "Needs sync",
      activeCaseId: input.activeCaseId,
      window,
      source: events.length ? "live" : "mock_idle",
    };
  }

  if (!input.activeCaseId || !events.length) {
    return {
      presence: "idle",
      statusLine: soft
        ? "On duty · waiting for your message"
        : "On duty · idle — waiting for traffic",
      activeCaseId: input.activeCaseId,
      window,
      source: "mock_idle",
    };
  }

  const statusLine = soft
    ? softLabel(latest?.type ?? "agent.listening", latest?.statusLine)
    : latest?.statusLine ?? "Listening";

  return {
    presence: "idle",
    statusLine,
    activeCaseId: input.activeCaseId,
    window,
    source: "live",
  };
}
