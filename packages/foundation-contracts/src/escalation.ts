import { z } from "zod";

/**
 * Closed escalation / HITL reason taxonomy (AE-61).
 * Soft escalate + hard HITL share this enum so Audit/metrics roll up cleanly.
 */
export const EscalationReasonSchema = z.enum([
  "empty_retrieve",
  "customer_requested",
  "spend_cap",
  "hardship_stop",
  "boss_manual",
  "other",
]);
export type EscalationReason = z.infer<typeof EscalationReasonSchema>;

const ALIASES: Record<string, EscalationReason> = {
  empty_retrieve: "empty_retrieve",
  customer_requested: "customer_requested",
  spend_cap: "spend_cap",
  hardship_stop: "hardship_stop",
  arrears_hardship_stop: "hardship_stop",
  boss_manual: "boss_manual",
  manual: "boss_manual",
  other: "other",
};

/** Map free-form / pack reason strings onto the closed enum. */
export function normalizeEscalationReason(
  raw: string | null | undefined,
): EscalationReason {
  if (!raw) return "other";
  const key = raw.trim().toLowerCase();
  return ALIASES[key] ?? "other";
}

/**
 * Customer asked to escalate after a refuse (button or short utterance).
 * Keep narrow so FAQ handbook hits about "escalation policy" still ground.
 * Prefer the Chat CTA → `requestEscalate` API; this covers typed follow-ups.
 */
export function isCustomerEscalateRequest(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t || t.length > 120) return false;
  // Questions about escalation are handbook FAQ — not escalate requests.
  if (
    t.includes("?") ||
    /^(what|how|will|does|do|when|where|why|can|are|is)\b/.test(t)
  ) {
    return false;
  }
  if (
    /^(yes[,!.\s]*)?(please[,!.\s]*)?escalate(\s+to\s+(a\s+)?human(\s+teammate)?)?[!.]*$/.test(
      t,
    )
  ) {
    return true;
  }
  if (
    /^(talk|speak|connect)\s+to\s+(a\s+)?(human|person|someone|teammate)[!.]*$/.test(
      t,
    )
  ) {
    return true;
  }
  if (/^i\s+(want|need)\s+(to\s+)?(escalate|a\s+human)\b/.test(t)) {
    return true;
  }
  if (/\brequest(ing)?\s+escalat/.test(t)) {
    return true;
  }
  return false;
}

/**
 * Closed HITL release resolution outcomes (AE-63).
 * Optional on `hitl.release` so Audit/metrics can count resolution mix
 * without a ticketing product.
 */
export const HitlReleaseResolutionSchema = z.enum([
  "resolved_customer",
  "approved_spend",
  "declined_spend",
  "handed_back",
  "policy_promoted",
  "other",
]);
export type HitlReleaseResolution = z.infer<typeof HitlReleaseResolutionSchema>;
