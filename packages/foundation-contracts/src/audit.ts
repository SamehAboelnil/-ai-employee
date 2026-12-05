import { z } from "zod";

export const AuditEventTypeSchema = z.enum([
  "case.opened",
  "disclosure.shown",
  "message.inbound",
  "message.outbound",
  "message.outbound.human",
  "inbound.prepared",
  "retrieve.executed",
  "answer.grounded",
  "answer.refused",
  /** Soft escalate — distinct from refuse so Ops can filter at a glance. */
  "answer.escalated",
  "tool.requested",
  "tool.completed",
  "pack.tools.bound",
  "pack.tool.routed",
  "hitl.takeover",
  "hitl.release",
  "kb.sync.started",
  "kb.sync.completed",
  "kb.sync.failed",
  /** Boss promoted a HITL/human reply into a KB policy draft (not yet knowledge). */
  "kb.draft.created",
  /** Office Admin explicitly approved a policy draft. */
  "kb.draft.approved",
  /** Approved draft ingested/synced into office KB (upload source). */
  "kb.draft.synced",
  /** Office Admin discarded a pending policy draft. */
  "kb.draft.rejected",
  /** Ops offboard stub cleared office runtime data (TrustPlane). */
  "office.offboarded",
  /** Office workflow playbook matched / stepped / finished (AE-69). */
  "workflow.matched",
  "workflow.step",
  "workflow.completed",
  "workflow.skipped",
  "workflow.created",
  "workflow.updated",
  "workflow.enabled",
  "workflow.disabled",
  "workflow.deleted",
  "auth.impersonation",
]);
export type AuditEventType = z.infer<typeof AuditEventTypeSchema>;

export const AuditEventSchema = z.object({
  id: z.string().uuid().optional(),
  officeId: z.string().uuid(),
  caseId: z.string().uuid().optional(),
  actor: z.string().min(1),
  type: AuditEventTypeSchema,
  payload: z.record(z.unknown()).default({}),
  createdAt: z.string().datetime().optional(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;
