/**
 * Optional bridge from pack spend-cap HITL to Foundation case takeover.
 * Pack must not import foundation-agent/db/audit — host injects sinks
 * (or a recording fake in tests) so Live + audit match channel takeover.
 */

export type HitlTakeoverRequest = {
  officeId: string;
  caseId: string;
  actor: string;
  reason?: string;
  payload?: Record<string, unknown>;
};

export type HitlReleaseRequest = {
  officeId: string;
  caseId: string;
  actor: string;
  payload?: Record<string, unknown>;
};

export type FoundationHitlBridge = {
  takeover(request: HitlTakeoverRequest): Promise<{ ok: boolean }>;
  release(request: HitlReleaseRequest): Promise<{ ok: boolean }>;
};

/** Duck-typed case pause/resume (matches apps/api store takeover/release). */
export type HitlCasePauseStore = {
  takeover(
    officeId: string,
    caseId: string,
    actor: string,
  ): Promise<unknown>;
  release(officeId: string, caseId: string): Promise<unknown>;
};

/** Duck-typed audit append (matches Foundation AuditWriter.append). */
export type HitlAuditSink = {
  append(event: {
    officeId: string;
    caseId?: string;
    actor: string;
    type: "hitl.takeover" | "hitl.release";
    payload: Record<string, unknown>;
  }): Promise<unknown>;
};

/** Duck-typed activity emit (matches Foundation ActivityWriter.emit). */
export type HitlActivitySink = {
  emit(event: {
    officeId: string;
    caseId: string;
    turnId: string;
    type: "agent.paused" | "agent.listening";
    statusLine?: string;
    payload: Record<string, unknown>;
  }): Promise<unknown>;
};

export type CreateFoundationHitlBridgeOptions = {
  store: HitlCasePauseStore;
  audit: HitlAuditSink;
  activity: HitlActivitySink;
  /** Stable turn id for Live activity rows when no agent turn is active. */
  activityTurnId?: string;
};

const DEFAULT_ACTIVITY_TURN = "00000000-0000-4000-8000-000000000000";

/**
 * Host helper: wire pack spend HITL to the same store/audit/activity
 * path as channel `POST .../takeover` and `.../release`.
 */
export function createFoundationHitlBridge(
  options: CreateFoundationHitlBridgeOptions,
): FoundationHitlBridge {
  const turnId = options.activityTurnId ?? DEFAULT_ACTIVITY_TURN;

  return {
    async takeover(request) {
      await options.store.takeover(
        request.officeId,
        request.caseId,
        request.actor,
      );
      await options.audit.append({
        officeId: request.officeId,
        caseId: request.caseId,
        actor: request.actor,
        type: "hitl.takeover",
        payload: {
          reason: request.reason ?? "spend_cap",
          ...(request.payload ?? {}),
        },
      });
      const reason = request.reason ?? "spend_cap";
      await options.activity.emit({
        officeId: request.officeId,
        caseId: request.caseId,
        turnId,
        type: "agent.paused",
        statusLine:
          reason === "spend_cap"
            ? "Paused — spend-cap approval"
            : "Paused — human takeover",
        payload: {
          actor: request.actor,
          reason,
          ...(request.payload ?? {}),
        },
      });
      return { ok: true };
    },

    async release(request) {
      await options.store.release(request.officeId, request.caseId);
      await options.audit.append({
        officeId: request.officeId,
        caseId: request.caseId,
        actor: request.actor,
        type: "hitl.release",
        payload: {
          reason: "spend_cap_resolved",
          ...(request.payload ?? {}),
        },
      });
      await options.activity.emit({
        officeId: request.officeId,
        caseId: request.caseId,
        turnId,
        type: "agent.listening",
        statusLine: "Listening — spend-cap cleared",
        payload: {
          releasedBy: request.actor,
          reason: "spend_cap_resolved",
          ...(request.payload ?? {}),
        },
      });
      return { ok: true };
    },
  };
}

/**
 * Clear a Foundation HITL pause opened for spend approval.
 * Hosts call this after a human approves (or declines) spend.
 */
export async function releaseSpendHitl(
  bridge: FoundationHitlBridge,
  request: HitlReleaseRequest,
): Promise<{ ok: boolean }> {
  return bridge.release(request);
}
