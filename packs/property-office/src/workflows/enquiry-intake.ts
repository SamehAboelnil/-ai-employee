import { z } from "zod";
import type { PmsConnector } from "../pms/connector.js";
import type { PmsEnquiry, PmsEnquiryIntent } from "../pms/types.js";

export const EnquiryIntakeInputSchema = z.object({
  officeId: z.string().min(1),
  subject: z.string().min(1),
  body: z.string().min(1),
  channel: z.string().optional(),
  customerRef: z.string().optional(),
  /** Optional override; otherwise inferred from subject/body heuristics. */
  intent: z
    .enum(["general", "maintenance", "sensitive", "unknown"])
    .optional(),
  dedupeKey: z.string().optional(),
});
export type EnquiryIntakeInput = z.infer<typeof EnquiryIntakeInputSchema>;

export type EnquiryIntakeResult = {
  workflow: "enquiry_intake";
  enquiry: PmsEnquiry;
  intent: PmsEnquiryIntent;
  next:
    | "log_only"
    | "start_maintenance"
    | "escalate_sensitive"
    | "needs_classification";
};

const MAINTENANCE_HINT =
  /\b(leak|leaking|broken|repair|maintenance|plumber|electrician|hot.?water|flood|blocked)\b/i;
const SENSITIVE_HINT =
  /\b(legal|evict|hardship|dispute|complaint|assault|threat)\b/i;

/** Lightweight intent heuristic — pack-local, not an LLM call. */
export function classifyEnquiryIntent(
  subject: string,
  body: string,
): PmsEnquiryIntent {
  const text = `${subject}\n${body}`;
  if (SENSITIVE_HINT.test(text)) return "sensitive";
  if (MAINTENANCE_HINT.test(text)) return "maintenance";
  if (text.trim().length > 0) return "general";
  return "unknown";
}

function nextStepForIntent(
  intent: PmsEnquiryIntent,
): EnquiryIntakeResult["next"] {
  switch (intent) {
    case "maintenance":
      return "start_maintenance";
    case "sensitive":
      return "escalate_sensitive";
    case "general":
      return "log_only";
    default:
      return "needs_classification";
  }
}

/**
 * Enquiry intake workflow: classify → create enquiry in mock/live PMS.
 * Does not write to Foundation; pack owns domain state via {@link PmsConnector}.
 */
export async function runEnquiryIntake(
  pms: PmsConnector,
  raw: EnquiryIntakeInput,
): Promise<EnquiryIntakeResult> {
  const input = EnquiryIntakeInputSchema.parse(raw);
  const intent =
    input.intent ?? classifyEnquiryIntent(input.subject, input.body);

  const enquiry = await pms.createEnquiry({
    officeId: input.officeId,
    subject: input.subject,
    body: input.body,
    intent,
    channel: input.channel,
    customerRef: input.customerRef,
    dedupeKey: input.dedupeKey,
  });

  return {
    workflow: "enquiry_intake",
    enquiry,
    intent,
    next: nextStepForIntent(intent),
  };
}
