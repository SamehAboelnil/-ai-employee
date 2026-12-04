import { z } from "zod";

export const PortalChatRequestSchema = z.object({
  message: z.string().min(1),
  caseId: z.string().uuid().optional(),
  customerRef: z.string().min(1).default("portal-customer"),
});
export type PortalChatRequest = z.infer<typeof PortalChatRequestSchema>;

export const PortalChatResponseSchema = z.object({
  caseId: z.string().uuid(),
  turnId: z.string().uuid(),
  outcome: z.enum(["grounded", "refused", "escalated", "paused", "error"]),
  reply: z.string(),
  citations: z
    .array(
      z.object({
        chunkId: z.string(),
        title: z.string(),
        excerpt: z.string(),
        score: z.number(),
        anchor: z.string().optional(),
        /** Knowledge sync time — Chat drawer surfaces for SA G6 stale UX. */
        syncedAt: z.string().datetime().optional(),
      }),
    )
    .default([]),
  activity: z
    .array(
      z.object({
        type: z.string(),
        statusLine: z.string().optional(),
      }),
    )
    .default([]),
});
export type PortalChatResponse = z.infer<typeof PortalChatResponseSchema>;
