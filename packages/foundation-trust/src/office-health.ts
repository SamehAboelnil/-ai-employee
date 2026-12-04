/**
 * Office health aggregate (Foundation M0).
 *
 * Process `/healthz` stays ALB-dumb. This module maps runtime + channels +
 * KB lag + last good grounded/refused turn → green / orange / red.
 *
 * Thresholds are documented in Context assumptions (pilot defaults).
 */

export type HealthTone = "green" | "orange" | "red";

export type HealthCheckId =
  | "runtime"
  | "channels"
  | "knowledge"
  | "agent";

export type HealthCheck = {
  id: HealthCheckId;
  tone: HealthTone;
  label: string;
  detail: string;
};

export type OfficeHealthSnapshot = {
  officeId: string;
  /** Worst of the four checks (red > orange > green). */
  overall: HealthTone;
  /** Short admin-facing line, e.g. "Healthy" / "Degraded: KB stale". */
  summary: string;
  checks: HealthCheck[];
  evaluatedAt: string;
  /** Policy windows used for this evaluation (ms). */
  policy: {
    kbLagMs: number;
    agentFreshMs: number;
    agentStaleMs: number;
  };
};

export type OfficeHealthInput = {
  officeId: string;
  now?: Date | string | number;
  /** Override pilot defaults (see assumptions). */
  policy?: {
    /** Max age of a healthy sync before KB goes orange. Default 24h. */
    kbLagMs?: number;
    /** Max age of last good turn for agent green. Default 24h. */
    agentFreshMs?: number;
    /** Beyond this, agent is red (after first traffic). Default 72h. */
    agentStaleMs?: number;
  };
  runtime: {
    /** Always true when this aggregate is served by a live API process. */
    apiOk: boolean;
    persistence: "memory" | "postgres";
    outboxMode: "memory" | "postgres";
    /** When outbox is postgres, worker /healthz result (null = unreachable). */
    workerOk: boolean | null;
    workerLastStatus?: "idle" | "processed" | "error" | string | null;
  };
  channels: {
    portal: string;
    sms: string;
    email: string;
    whatsapp: string;
  };
  /** Employee duty chip — HITL pause is intentional, not a runtime failure. */
  employeeStatus: "on_duty" | "needs_sync" | "paused" | string;
  knowledge: {
    sources: Array<{
      id: string;
      status: string;
      syncedAt: string | null;
    }>;
  };
  agent: {
    /** Latest answer.grounded / answer.refused (or outbound outcome) timestamp. */
    lastGoodTurnAt: string | null;
    lastGoodTurnType?: string | null;
    /** True when office has any inbound/outbound traffic or audit noise. */
    hasTraffic: boolean;
  };
};

const HOUR = 60 * 60 * 1000;
const DEFAULT_KB_LAG_MS = 24 * HOUR;
const DEFAULT_AGENT_FRESH_MS = 24 * HOUR;
const DEFAULT_AGENT_STALE_MS = 72 * HOUR;

const TONE_RANK: Record<HealthTone, number> = {
  green: 0,
  orange: 1,
  red: 2,
};

const CHANNEL_OK = new Set([
  "connected",
  "sandbox",
  "mailpit",
]);

function asDate(now?: Date | string | number): Date {
  if (now === undefined) return new Date();
  return now instanceof Date ? now : new Date(now);
}

function ageMs(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, now.getTime() - t);
}

function worstTone(tones: HealthTone[]): HealthTone {
  let worst: HealthTone = "green";
  for (const t of tones) {
    if (TONE_RANK[t] > TONE_RANK[worst]) worst = t;
  }
  return worst;
}

function checkRuntime(input: OfficeHealthInput): HealthCheck {
  const { runtime } = input;
  if (!runtime.apiOk) {
    return {
      id: "runtime",
      tone: "red",
      label: "Runtime",
      detail: "API process unhealthy",
    };
  }

  if (runtime.outboxMode === "postgres") {
    if (runtime.workerOk === null) {
      return {
        id: "runtime",
        tone: "orange",
        label: "Runtime",
        detail: "API up; worker healthz unreachable (postgres outbox)",
      };
    }
    if (!runtime.workerOk || runtime.workerLastStatus === "error") {
      return {
        id: "runtime",
        tone: "red",
        label: "Runtime",
        detail:
          runtime.workerLastStatus === "error"
            ? "Worker reporting error on outbox tick"
            : "Worker process down (postgres outbox)",
      };
    }
  }

  return {
    id: "runtime",
    tone: "green",
    label: "Runtime",
    detail:
      runtime.outboxMode === "postgres"
        ? `API + worker ok (${runtime.persistence})`
        : `API ok · outbox memory (${runtime.persistence})`,
  };
}

function checkChannels(input: OfficeHealthInput): HealthCheck {
  const ch = input.channels;
  if (ch.portal !== "connected") {
    return {
      id: "channels",
      tone: "red",
      label: "Channels",
      detail: "Portal channel not connected",
    };
  }

  const entries = (
    ["sms", "email", "whatsapp"] as const
  ).map((k) => ({ key: k, status: ch[k] }));

  const disconnected = entries.filter((e) => e.status === "disconnected");
  if (disconnected.length) {
    return {
      id: "channels",
      tone: "red",
      label: "Channels",
      detail: `Disconnected: ${disconnected.map((d) => d.key).join(", ")}`,
    };
  }

  const stubs = entries.filter((e) => e.status === "stub" || !e.status);
  if (stubs.length) {
    return {
      id: "channels",
      tone: "orange",
      label: "Channels",
      detail: `Portal connected; stub pending: ${stubs.map((s) => s.key).join(", ")}`,
    };
  }

  const unknown = entries.filter((e) => !CHANNEL_OK.has(e.status));
  if (unknown.length) {
    return {
      id: "channels",
      tone: "orange",
      label: "Channels",
      detail: `Unusual channel status: ${unknown.map((u) => `${u.key}=${u.status}`).join(", ")}`,
    };
  }

  return {
    id: "channels",
    tone: "green",
    label: "Channels",
    detail: "Portal + bound channels connected/sandbox/mailpit",
  };
}

function checkKnowledge(
  input: OfficeHealthInput,
  now: Date,
  kbLagMs: number,
): HealthCheck {
  const sources = input.knowledge.sources ?? [];
  if (!sources.length) {
    return {
      id: "knowledge",
      tone: "red",
      label: "Knowledge",
      detail: "No knowledge sources",
    };
  }

  const healthy = sources.filter(
    (s) => s.status === "healthy" || s.status === "ready",
  );
  const failed = sources.filter((s) => s.status === "failed");
  const syncing = sources.filter((s) => s.status === "syncing");

  if (!healthy.length) {
    if (syncing.length) {
      return {
        id: "knowledge",
        tone: "orange",
        label: "Knowledge",
        detail: "Sync in progress; no healthy source yet",
      };
    }
    return {
      id: "knowledge",
      tone: "red",
      label: "Knowledge",
      detail: failed.length
        ? `Sync failed (${failed.length} source${failed.length === 1 ? "" : "s"})`
        : "No healthy knowledge source",
    };
  }

  const freshest = healthy
    .map((s) => ageMs(s.syncedAt, now))
    .filter((a): a is number => a !== null)
    .sort((a, b) => a - b)[0];

  if (freshest === undefined) {
    return {
      id: "knowledge",
      tone: "orange",
      label: "Knowledge",
      detail: "Healthy source missing syncedAt",
    };
  }

  if (freshest > kbLagMs) {
    const hours = Math.round(freshest / HOUR);
    return {
      id: "knowledge",
      tone: "orange",
      label: "Knowledge",
      detail: `KB healthy but stale (~${hours}h since sync; policy ${Math.round(kbLagMs / HOUR)}h)`,
    };
  }

  if (failed.length) {
    return {
      id: "knowledge",
      tone: "orange",
      label: "Knowledge",
      detail: `≥1 healthy; ${failed.length} failed source(s)`,
    };
  }

  return {
    id: "knowledge",
    tone: "green",
    label: "Knowledge",
    detail: `≥1 source healthy · sync within ${Math.round(kbLagMs / HOUR)}h`,
  };
}

function checkAgent(
  input: OfficeHealthInput,
  now: Date,
  agentFreshMs: number,
  agentStaleMs: number,
): HealthCheck {
  if (input.employeeStatus === "paused") {
    const age = ageMs(input.agent.lastGoodTurnAt, now);
    const fresh =
      age !== null && age <= agentFreshMs
        ? ` · last good turn ${input.agent.lastGoodTurnType ?? "ok"}`
        : "";
    return {
      id: "agent",
      tone: "orange",
      label: "Agent",
      detail: `HITL paused (On duty chip: Paused)${fresh}`,
    };
  }

  const age = ageMs(input.agent.lastGoodTurnAt, now);
  if (age === null) {
    if (!input.agent.hasTraffic) {
      return {
        id: "agent",
        tone: "orange",
        label: "Agent",
        detail: "Awaiting first grounded or clean refused turn",
      };
    }
    return {
      id: "agent",
      tone: "red",
      label: "Agent",
      detail: "Traffic seen but no grounded/refused turn",
    };
  }

  if (age <= agentFreshMs) {
    return {
      id: "agent",
      tone: "green",
      label: "Agent",
      detail: `Last good turn (${input.agent.lastGoodTurnType ?? "grounded|refused"}) within ${Math.round(agentFreshMs / HOUR)}h`,
    };
  }

  if (age <= agentStaleMs) {
    return {
      id: "agent",
      tone: "orange",
      label: "Agent",
      detail: `Last good turn aging (~${Math.round(age / HOUR)}h; green ≤${Math.round(agentFreshMs / HOUR)}h)`,
    };
  }

  return {
    id: "agent",
    tone: "red",
    label: "Agent",
    detail: `Silence — last good turn ~${Math.round(age / HOUR)}h ago (red >${Math.round(agentStaleMs / HOUR)}h)`,
  };
}

function buildSummary(overall: HealthTone, checks: HealthCheck[]): string {
  if (overall === "green") return "Healthy";
  const bad = checks.filter((c) => c.tone === overall);
  const focus = bad[0] ?? checks.find((c) => c.tone !== "green");
  if (!focus) return overall === "red" ? "Unhealthy" : "Degraded";
  if (overall === "red") {
    if (focus.id === "runtime") return "Unhealthy: runtime";
    if (focus.id === "channels") return "Unhealthy: channels";
    if (focus.id === "knowledge") return "Unhealthy: KB";
    if (focus.id === "agent") return "Unhealthy: agent silence";
    return "Unhealthy";
  }
  if (focus.id === "knowledge") {
    if (focus.detail.toLowerCase().includes("stale")) return "Degraded: KB stale";
    return "Degraded: knowledge";
  }
  if (focus.id === "channels") return "Degraded: channels";
  if (focus.id === "agent") {
    if (focus.detail.includes("HITL")) return "Degraded: HITL paused";
    if (focus.detail.includes("Awaiting")) return "Degraded: awaiting first turn";
    return "Degraded: agent";
  }
  if (focus.id === "runtime") return "Degraded: runtime";
  return "Degraded";
}

/**
 * Pure aggregate — map four Foundation SLIs to green/orange/red.
 * Does not perform I/O; callers gather store/audit/worker snapshots.
 */
export function aggregateOfficeHealth(
  input: OfficeHealthInput,
): OfficeHealthSnapshot {
  const now = asDate(input.now);
  const kbLagMs = input.policy?.kbLagMs ?? DEFAULT_KB_LAG_MS;
  const agentFreshMs = input.policy?.agentFreshMs ?? DEFAULT_AGENT_FRESH_MS;
  const agentStaleMs = input.policy?.agentStaleMs ?? DEFAULT_AGENT_STALE_MS;

  const checks: HealthCheck[] = [
    checkRuntime(input),
    checkChannels(input),
    checkKnowledge(input, now, kbLagMs),
    checkAgent(input, now, agentFreshMs, agentStaleMs),
  ];

  const overall = worstTone(checks.map((c) => c.tone));

  return {
    officeId: input.officeId,
    overall,
    summary: buildSummary(overall, checks),
    checks,
    evaluatedAt: now.toISOString(),
    policy: { kbLagMs, agentFreshMs, agentStaleMs },
  };
}

/** Map aggregate tone → portal `data-tone` (ok | warn | danger). */
export function healthToneToPortal(tone: HealthTone): "ok" | "warn" | "danger" {
  if (tone === "green") return "ok";
  if (tone === "orange") return "warn";
  return "danger";
}

/** Pick latest good turn from audit-like rows (ascending or any order). */
export function findLastGoodTurn(
  events: ReadonlyArray<{
    type: string;
    createdAt?: string | null;
    payload?: Record<string, unknown> | null;
  }>,
): { at: string; type: string } | null {
  let best: { at: string; type: string; ms: number } | null = null;
  for (const e of events) {
    let type: string | null = null;
    if (
      e.type === "answer.grounded" ||
      e.type === "answer.refused" ||
      e.type === "answer.escalated"
    ) {
      type = e.type;
    } else if (e.type === "message.outbound") {
      const outcome = e.payload?.outcome;
      if (
        outcome === "grounded" ||
        outcome === "refused" ||
        outcome === "escalated"
      ) {
        type = `message.outbound:${outcome}`;
      }
    }
    if (!type || !e.createdAt) continue;
    const ms = Date.parse(e.createdAt);
    if (Number.isNaN(ms)) continue;
    if (!best || ms >= best.ms) {
      best = { at: e.createdAt, type, ms };
    }
  }
  return best ? { at: best.at, type: best.type } : null;
}

/** Cheap traffic signal for agent silence rules. */
export function auditHasTraffic(
  events: ReadonlyArray<{ type: string }>,
): boolean {
  return events.some((e) =>
    [
      "message.inbound",
      "message.outbound",
      "answer.grounded",
      "answer.refused",
      "answer.escalated",
      "retrieve.executed",
      "tool.requested",
      "agent.turn",
    ].includes(e.type),
  );
}
