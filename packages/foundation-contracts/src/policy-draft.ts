import { z } from "zod";

/**
 * Boss coaching → knowledge: HITL/human replies can become handbook drafts.
 * Drafts are never knowledge until Office Admin explicitly approves + sync.
 * Thin slice: KB article only (job-scope amendment is a later option).
 */
export const PolicyDraftKindSchema = z.enum(["kb_article"]);
export type PolicyDraftKind = z.infer<typeof PolicyDraftKindSchema>;

export const PolicyDraftStatusSchema = z.enum([
  "draft",
  "approved",
  "synced",
  "rejected",
]);
export type PolicyDraftStatus = z.infer<typeof PolicyDraftStatusSchema>;

export const PolicyDraftSchema = z.object({
  id: z.string().uuid(),
  officeId: z.string().uuid(),
  caseId: z.string().uuid(),
  messageId: z.string().min(1),
  kind: PolicyDraftKindSchema.default("kb_article"),
  title: z.string().min(1),
  body: z.string().min(1),
  status: PolicyDraftStatusSchema,
  createdBy: z.string().min(1),
  createdAt: z.string().datetime(),
  approvedBy: z.string().min(1).optional(),
  approvedAt: z.string().datetime().optional(),
  syncedAt: z.string().datetime().optional(),
  knowledgeSourceId: z.string().uuid().optional(),
  rejectedBy: z.string().min(1).optional(),
  rejectedAt: z.string().datetime().optional(),
});
export type PolicyDraft = z.infer<typeof PolicyDraftSchema>;

export const CreatePolicyDraftSchema = z.object({
  caseId: z.string().uuid(),
  messageId: z.string().min(1),
  title: z.string().min(1).max(200).optional(),
  kind: PolicyDraftKindSchema.optional(),
});
export type CreatePolicyDraft = z.infer<typeof CreatePolicyDraftSchema>;

/** Edit title/body before Approve & sync (conversational HITL ≠ handbook text). */
export const UpdatePolicyDraftSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  body: z.string().min(1).max(50_000).optional(),
});
export type UpdatePolicyDraft = z.infer<typeof UpdatePolicyDraftSchema>;

/** Optional last-chance edits on approve; otherwise uses current draft fields. */
export const ApprovePolicyDraftSchema = z.object({
  actor: z.string().min(1).optional(),
  title: z.string().min(1).max(200).optional(),
  body: z.string().min(1).max(50_000).optional(),
});
export type ApprovePolicyDraft = z.infer<typeof ApprovePolicyDraftSchema>;
