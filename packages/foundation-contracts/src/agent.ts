import { z } from "zod";

/** Exactly five ToolBus tools in M0 — no vertical tools. */
export const FoundationToolSchema = z.enum([
  "search_kb",
  "get_chunk",
  "send_channel",
  "escalate_human",
  "create_internal_task",
]);
export type FoundationTool = z.infer<typeof FoundationToolSchema>;

export const ToolSpecSchema = z.object({
  name: FoundationToolSchema,
  description: z.string(),
  // Zod schemas are attached at runtime; keep a loose input shape here.
  inputSchema: z.record(z.unknown()).optional(),
});
export type ToolSpec = z.infer<typeof ToolSpecSchema>;

export const TurnInputSchema = z.object({
  officeId: z.string().uuid(),
  caseId: z.string().uuid(),
  trigger: z.enum(["inbound", "deferred"]),
});
export type TurnInput = z.infer<typeof TurnInputSchema>;

export const TurnResultSchema = z.object({
  turnId: z.string().uuid(),
  outcome: z.enum([
    "grounded",
    "refused",
    "escalated",
    "paused",
    "error",
  ]),
  replyBody: z.string().optional(),
  citationIds: z.array(z.string()).optional(),
  reason: z.string().optional(),
});
export type TurnResult = z.infer<typeof TurnResultSchema>;

export const AgentBudgetSchema = z.object({
  maxToolCalls: z.number().int().positive().default(6),
  maxLlmCalls: z.number().int().positive().default(3),
  maxTokens: z.number().int().positive().default(8000),
  wallClockMs: z.number().int().positive().default(30_000),
});
export type AgentBudget = z.infer<typeof AgentBudgetSchema>;
