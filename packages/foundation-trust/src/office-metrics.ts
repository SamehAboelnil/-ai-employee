/**
 * Thin office escalation / agent-performance rollup (AE-61).
 * Derived from audit (+ optional case pause state) — no second LLM judge.
 */

import {
  normalizeEscalationReason,
  type EscalationReason,
} from "@ai-employee/foundation-contracts";

export type AuditLike = {
  type: string;
  caseId?: string | null;
  createdAt?: string | null;
  actor?: string;
  payload?: Record<string, unknown> | null;
};

export type CasePauseLike = {
  id: string;
  takenOverBy?: string | null;
};

export type OfficeMetricsInput = {
  officeId: string;
  events: ReadonlyArray<AuditLike>;
  /** Optional case rows for open HITL pause count. */
  cases?: ReadonlyArray<CasePauseLike>;
  now?: Date | string | number;
  /** Soft-escalate / HITL without release or human outbound within this window. */
  openEscalationSlaMs?: number;
  /** Only count events at/after this ISO time (inclusive). */
  windowStart?: string | null;
};

export type OfficeMetricsSnapshot = {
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
    /** answer.grounded / answerTurns */
    citeRate: number | null;
    /** answer.refused / answerTurns */
    refuseRate: number | null;
    /** soft escalate / answerTurns */
    softEscalateRate: number | null;
    /** cases with ≥1 hitl.takeover / cases with traffic */
    hitlRate: number | null;
    /** spend_cap HITL takeovers / hitlTakeovers */
    spendCapPauseRate: number | null;
    /** hardship_stop HITL takeovers / hitlTakeovers */
    hardshipStopRate: number | null;
    /**
     * Cases with soft-escalate or HITL that later emit kb.draft.synced /
     * cases with soft-escalate or HITL.
     */
    escalateToPolicyRate: number | null;
  };
  openEscalations: number;
  hitlTiming: {
    /** Median ms from first soft-escalate signal → takeover (null samples ignored). */
    timeToHitlMsP50: number | null;
    /** Median ms takeover → release. */
    timeInHitlMsP50: number | null;
    timeToHitlSamples: number;
    timeInHitlSamples: number;
  };
  /** Closed release resolution mix from hitl.release payloads. */
  releaseResolutions: Record<string, number>;
};

const DEFAULT_OPEN_SLA_MS = 15 * 60 * 1000;

function asDate(now?: Date | string | number): Date {
  if (now === undefined) return new Date();
  return now instanceof Date ? now : new Date(now);
}

function eventMs(e: AuditLike): number | null {
  if (!e.createdAt) return null;
  const ms = Date.parse(e.createdAt);
  return Number.isNaN(ms) ? null : ms;
}

function rate(num: number, den: number): number | null {
  if (den <= 0) return null;
  return num / den;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1]! + sorted[mid]!) / 2;
  }
  return sorted[mid]!;
}

function isSoftEscalateEvent(e: AuditLike): boolean {
  if (e.type === "answer.escalated") return true;
  if (e.type === "answer.refused" && e.payload?.escalated === true) return true;
  if (e.type === "message.outbound" && e.payload?.outcome === "escalated") {
    return true;
  }
  if (e.type === "tool.requested" || e.type === "tool.completed") {
    return e.payload?.tool === "escalate_human";
  }
  return false;
}

function takeoverReason(e: AuditLike): EscalationReason | null {
  if (e.type !== "hitl.takeover") return null;
  const raw =
    typeof e.payload?.reason === "string" ? e.payload.reason : undefined;
  if (raw) return normalizeEscalationReason(raw);
  if (e.actor?.startsWith("spend")) return "spend_cap";
  if (e.actor === "escalate-hitl") return "other";
  return "boss_manual";
}

/**
 * Aggregate cite / refuse / soft-escalate / HITL rates + open count + timings.
 */
export function aggregateOfficeMetrics(
  input: OfficeMetricsInput,
): OfficeMetricsSnapshot {
  const now = asDate(input.now);
  const sla = input.openEscalationSlaMs ?? DEFAULT_OPEN_SLA_MS;
  const windowStartMs = input.windowStart
    ? Date.parse(input.windowStart)
    : null;

  const events = input.events.filter((e) => {
    if (windowStartMs == null || Number.isNaN(windowStartMs)) return true;
    const ms = eventMs(e);
    return ms != null && ms >= windowStartMs;
  });

  let grounded = 0;
  let refused = 0;
  let escalated = 0;
  let hitlTakeovers = 0;
  let spendCapTakeovers = 0;
  let hardshipTakeovers = 0;

  const trafficCases = new Set<string>();
  const hitlCases = new Set<string>();
  const escalateOrHitlCases = new Set<string>();
  const policySyncedCases = new Set<string>();
  const softByCase = new Map<string, number>();
  const takeoverByCase = new Map<string, number>();
  const releaseByCase = new Map<string, number>();
  const humanOutByCase = new Map<string, number>();
  const releaseResolutions: Record<string, number> = {};

  for (const e of events) {
    const ms = eventMs(e);
    const caseId = e.caseId ?? undefined;
    if (caseId) {
      if (
        [
          "message.inbound",
          "message.outbound",
          "answer.grounded",
          "answer.refused",
          "answer.escalated",
          "retrieve.executed",
          "tool.requested",
          "hitl.takeover",
        ].includes(e.type)
      ) {
        trafficCases.add(caseId);
      }
    }

    if (e.type === "answer.grounded") grounded += 1;
    else if (e.type === "answer.escalated") {
      escalated += 1;
      if (caseId) escalateOrHitlCases.add(caseId);
    } else if (e.type === "answer.refused") {
      if (e.payload?.escalated === true) {
        escalated += 1;
        if (caseId) escalateOrHitlCases.add(caseId);
      } else refused += 1;
    }

    if (e.type === "hitl.takeover") {
      hitlTakeovers += 1;
      const reason = takeoverReason(e);
      if (reason === "spend_cap") spendCapTakeovers += 1;
      if (reason === "hardship_stop") hardshipTakeovers += 1;
      if (caseId) escalateOrHitlCases.add(caseId);
      if (caseId && ms != null) {
        hitlCases.add(caseId);
        const prev = takeoverByCase.get(caseId);
        if (prev == null || ms < prev) takeoverByCase.set(caseId, ms);
      }
    }

    if (e.type === "hitl.release") {
      if (caseId && ms != null) {
        const prev = releaseByCase.get(caseId);
        if (prev == null || ms > prev) releaseByCase.set(caseId, ms);
      }
      const resolution =
        typeof e.payload?.resolution === "string"
          ? e.payload.resolution
          : "unspecified";
      releaseResolutions[resolution] = (releaseResolutions[resolution] ?? 0) + 1;
    }

    if (e.type === "kb.draft.synced" && caseId) {
      policySyncedCases.add(caseId);
    }

    if (e.type === "message.outbound.human" && caseId && ms != null) {
      const prev = humanOutByCase.get(caseId);
      if (prev == null || ms < prev) humanOutByCase.set(caseId, ms);
    }

    if (isSoftEscalateEvent(e) && caseId && ms != null) {
      escalateOrHitlCases.add(caseId);
      const prev = softByCase.get(caseId);
      if (prev == null || ms < prev) softByCase.set(caseId, ms);
    }
  }

  let escalateToPolicy = 0;
  for (const caseId of escalateOrHitlCases) {
    if (policySyncedCases.has(caseId)) escalateToPolicy += 1;
  }

  const answerTurns = grounded + refused + escalated;

  const timeToHitl: number[] = [];
  for (const [caseId, takeoverMs] of takeoverByCase) {
    const softMs = softByCase.get(caseId);
    if (softMs != null && takeoverMs >= softMs) {
      timeToHitl.push(takeoverMs - softMs);
    }
  }

  const timeInHitl: number[] = [];
  for (const [caseId, takeoverMs] of takeoverByCase) {
    const releaseMs = releaseByCase.get(caseId);
    if (releaseMs != null && releaseMs >= takeoverMs) {
      timeInHitl.push(releaseMs - takeoverMs);
    }
  }

  // Open escalations: soft-escalated or HITL-paused without release / human
  // outbound within SLA (or still paused now).
  const openCases = new Set<string>();
  for (const [caseId, softMs] of softByCase) {
    const takeoverMs = takeoverByCase.get(caseId);
    const releaseMs = releaseByCase.get(caseId);
    const humanMs = humanOutByCase.get(caseId);
    const closed =
      (releaseMs != null && releaseMs >= softMs) ||
      (humanMs != null && humanMs >= softMs);
    if (closed) continue;
    const anchor = takeoverMs ?? softMs;
    if (now.getTime() - anchor >= sla || takeoverMs != null) {
      // Still open if paused without release, or soft past SLA without close.
      if (releaseMs == null) openCases.add(caseId);
    }
  }
  for (const c of input.cases ?? []) {
    if (c.takenOverBy) openCases.add(c.id);
  }

  return {
    officeId: input.officeId,
    evaluatedAt: now.toISOString(),
    windowStart: input.windowStart ?? null,
    openEscalationSlaMs: sla,
    totals: {
      grounded,
      refused,
      escalated,
      answerTurns,
      hitlTakeovers,
      casesWithTraffic: trafficCases.size,
      casesWithHitl: hitlCases.size,
    },
    rates: {
      citeRate: rate(grounded, answerTurns),
      refuseRate: rate(refused, answerTurns),
      softEscalateRate: rate(escalated, answerTurns),
      hitlRate: rate(hitlCases.size, Math.max(trafficCases.size, 1)),
      spendCapPauseRate: rate(spendCapTakeovers, Math.max(hitlTakeovers, 1)),
      hardshipStopRate: rate(hardshipTakeovers, Math.max(hitlTakeovers, 1)),
      escalateToPolicyRate: rate(
        escalateToPolicy,
        Math.max(escalateOrHitlCases.size, 1),
      ),
    },
    openEscalations: openCases.size,
    hitlTiming: {
      timeToHitlMsP50: median(timeToHitl),
      timeInHitlMsP50: median(timeInHitl),
      timeToHitlSamples: timeToHitl.length,
      timeInHitlSamples: timeInHitl.length,
    },
    releaseResolutions,
  };
}

/** Per-case HITL timing from audit (Audit header / Live). */
export function caseHitlTiming(
  events: ReadonlyArray<AuditLike>,
): {
  timeToHitlMs: number | null;
  timeInHitlMs: number | null;
  softEscalateAt: string | null;
  takeoverAt: string | null;
  releaseAt: string | null;
  takeoverReason: EscalationReason | null;
} {
  let softAt: string | null = null;
  let softMs: number | null = null;
  let takeoverAt: string | null = null;
  let takeoverMs: number | null = null;
  let releaseAt: string | null = null;
  let releaseMs: number | null = null;
  let reason: EscalationReason | null = null;

  for (const e of events) {
    const ms = eventMs(e);
    if (ms == null) continue;
    if (isSoftEscalateEvent(e)) {
      if (softMs == null || ms < softMs) {
        softMs = ms;
        softAt = e.createdAt ?? null;
      }
    }
    if (e.type === "hitl.takeover") {
      if (takeoverMs == null || ms < takeoverMs) {
        takeoverMs = ms;
        takeoverAt = e.createdAt ?? null;
        reason = takeoverReason(e);
      }
    }
    if (e.type === "hitl.release") {
      if (releaseMs == null || ms > releaseMs) {
        releaseMs = ms;
        releaseAt = e.createdAt ?? null;
      }
    }
  }

  return {
    softEscalateAt: softAt,
    takeoverAt,
    releaseAt,
    takeoverReason: reason,
    timeToHitlMs:
      softMs != null && takeoverMs != null && takeoverMs >= softMs
        ? takeoverMs - softMs
        : null,
    timeInHitlMs:
      takeoverMs != null && releaseMs != null && releaseMs >= takeoverMs
        ? releaseMs - takeoverMs
        : null,
  };
}
