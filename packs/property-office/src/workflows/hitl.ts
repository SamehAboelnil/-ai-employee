/**
 * Pack-local HITL spend-cap approval for Property Office workflows.
 * Optionally bridges pending approvals to Foundation hitl.takeover/release
 * via an injected {@link FoundationHitlBridge} (portal Live + audit).
 */

import type { FoundationHitlBridge } from "../foundation/hitl-bridge.js";

export type HitlApprovalKind = "spend_cap";

export type HitlApprovalRequest = {
  kind: HitlApprovalKind;
  estimatedSpendAud: number;
  spendCapAud: number;
  enquiryId?: string;
  summary?: string;
  /** Required to open Foundation takeover when a bridge is injected. */
  officeId?: string;
  caseId?: string;
};

export type HitlApprovalResult = {
  mode: "stub" | "foundation";
  kind: HitlApprovalKind;
  required: boolean;
  approved: boolean;
  reason: string;
  approvedBy?: string;
  estimatedSpendAud: number;
  spendCapAud: number;
  /** True when Foundation takeover/release was invoked for this decision. */
  foundationHitl?: boolean;
};

export type ResolveSpendApprovalOptions = {
  autoApprove?: boolean;
  approvedBy?: string;
  /**
   * When pending (over cap and not auto-approved), call Foundation
   * takeover so Live/audit match channel HITL. No-op when absent.
   */
  hitl?: FoundationHitlBridge;
  /** Actor recorded on Foundation takeover (defaults to spend-hitl). */
  hitlActor?: string;
};

export const DEFAULT_SPEND_CAP_AUD = 500;

/**
 * Demo-honest default for over-cap spend.
 * `PROPERTY_SPEND_AUTO_APPROVE=true` restores stub auto-approve;
 * unset / false → pending HITL (pilot-visible Live pause).
 */
export function defaultSpendAutoApprove(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = env.PROPERTY_SPEND_AUTO_APPROVE?.trim().toLowerCase();
  if (raw === "true" || raw === "1" || raw === "yes") return true;
  if (raw === "false" || raw === "0" || raw === "no") return false;
  // Demo profile: pending human approval when over cap.
  return false;
}

/**
 * Resolve spend-cap approval (sync stub path).
 * Prefer {@link gateSpendApproval} when a Foundation HITL bridge may be used.
 */
export function resolveSpendApproval(
  request: HitlApprovalRequest,
  options: Omit<ResolveSpendApprovalOptions, "hitl" | "hitlActor"> = {},
): HitlApprovalResult {
  const required = request.estimatedSpendAud > request.spendCapAud;
  if (!required) {
    return {
      mode: "stub",
      kind: request.kind,
      required: false,
      approved: true,
      reason: "within_spend_cap",
      estimatedSpendAud: request.estimatedSpendAud,
      spendCapAud: request.spendCapAud,
    };
  }

  const autoApprove =
    options.autoApprove !== undefined
      ? options.autoApprove
      : defaultSpendAutoApprove();
  if (autoApprove) {
    return {
      mode: "stub",
      kind: request.kind,
      required: true,
      approved: true,
      reason: "stub_auto_approved",
      approvedBy: options.approvedBy ?? "hitl-stub",
      estimatedSpendAud: request.estimatedSpendAud,
      spendCapAud: request.spendCapAud,
    };
  }

  return {
    mode: "stub",
    kind: request.kind,
    required: true,
    approved: false,
    reason: "pending_human_approval",
    estimatedSpendAud: request.estimatedSpendAud,
    spendCapAud: request.spendCapAud,
  };
}

/**
 * Resolve spend-cap approval and, when pending with a bridge + case ids,
 * open Foundation HITL takeover (audit `hitl.takeover` + Live pause).
 */
export async function gateSpendApproval(
  request: HitlApprovalRequest,
  options: ResolveSpendApprovalOptions = {},
): Promise<HitlApprovalResult> {
  const base = resolveSpendApproval(request, {
    autoApprove: options.autoApprove,
    approvedBy: options.approvedBy,
  });

  if (!(base.required && !base.approved)) {
    return base;
  }

  const bridge = options.hitl;
  const officeId = request.officeId;
  const caseId = request.caseId;
  if (!bridge || !officeId || !caseId) {
    return base;
  }

  const actor = options.hitlActor ?? options.approvedBy ?? "spend-hitl";
  await bridge.takeover({
    officeId,
    caseId,
    actor,
    reason: "spend_cap",
    payload: {
      kind: request.kind,
      estimatedSpendAud: request.estimatedSpendAud,
      spendCapAud: request.spendCapAud,
      enquiryId: request.enquiryId,
      summary: request.summary,
    },
  });

  return {
    ...base,
    mode: "foundation",
    foundationHitl: true,
    reason: "pending_human_approval",
  };
}
