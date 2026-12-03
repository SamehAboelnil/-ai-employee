/**
 * Pack-local HITL approval stub for Property Office workflows.
 * Not wired to Foundation takeover yet — records approval intent only.
 */

export type HitlApprovalKind = "spend_cap";

export type HitlApprovalRequest = {
  kind: HitlApprovalKind;
  estimatedSpendAud: number;
  spendCapAud: number;
  enquiryId?: string;
  summary?: string;
};

export type HitlApprovalResult = {
  mode: "stub";
  kind: HitlApprovalKind;
  required: boolean;
  approved: boolean;
  reason: string;
  approvedBy?: string;
  estimatedSpendAud: number;
  spendCapAud: number;
};

export const DEFAULT_SPEND_CAP_AUD = 500;

/**
 * Resolve spend-cap approval.
 * When over cap: approval is required. Stub auto-approves unless
 * `autoApprove` is explicitly false (pending human).
 */
export function resolveSpendApproval(
  request: HitlApprovalRequest,
  options: { autoApprove?: boolean; approvedBy?: string } = {},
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

  const autoApprove = options.autoApprove !== false;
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
