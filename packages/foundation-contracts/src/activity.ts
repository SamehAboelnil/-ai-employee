import { z } from "zod";

export const ActivityEventTypeSchema = z.enum([
  "agent.listening",
  "agent.retrieving",
  "tool.kb.retrieve",
  "tool.kb.cite",
  "agent.drafting",
  "agent.grounded",
  "agent.refused",
  "agent.escalating",
  "agent.paused",
]);
export type ActivityEventType = z.infer<typeof ActivityEventTypeSchema>;

export const ActivityEventSchema = z.object({
  id: z.string().uuid().optional(),
  officeId: z.string().uuid(),
  caseId: z.string().uuid(),
  turnId: z.string().uuid(),
  type: ActivityEventTypeSchema,
  statusLine: z.string().optional(),
  payload: z.record(z.unknown()).default({}),
  createdAt: z.string().datetime().optional(),
});
export type ActivityEvent = z.infer<typeof ActivityEventSchema>;
