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

/** Zod-validated ToolBus inputs — no raw provider HTTP from prompts. */
export const SearchKbInputSchema = z.object({
  officeId: z.string().uuid(),
  query: z.string().min(1),
  k: z.number().int().positive().max(20).optional().default(3),
});
export type SearchKbInput = z.infer<typeof SearchKbInputSchema>;

export const GetChunkInputSchema = z.object({
  officeId: z.string().uuid(),
  chunkId: z.string().min(1),
});
export type GetChunkInput = z.infer<typeof GetChunkInputSchema>;

export const SendChannelInputSchema = z.object({
  officeId: z.string().uuid(),
  caseId: z.string().uuid(),
  body: z.string().min(1),
  channel: z.enum(["whatsapp", "sms", "email", "portal"]).optional(),
});
export type SendChannelInput = z.infer<typeof SendChannelInputSchema>;

export const EscalateHumanInputSchema = z.object({
  officeId: z.string().uuid(),
  caseId: z.string().uuid(),
  /** Free-form or closed taxonomy; host normalizes via normalizeEscalationReason. */
  reason: z.string().min(1).optional(),
});
export type EscalateHumanInput = z.infer<typeof EscalateHumanInputSchema>;

export const CreateInternalTaskInputSchema = z.object({
  officeId: z.string().uuid(),
  caseId: z.string().uuid().optional(),
  title: z.string().min(1),
});
export type CreateInternalTaskInput = z.infer<
  typeof CreateInternalTaskInputSchema
>;

export const ToolInputSchemas = {
  search_kb: SearchKbInputSchema,
  get_chunk: GetChunkInputSchema,
  send_channel: SendChannelInputSchema,
  escalate_human: EscalateHumanInputSchema,
  create_internal_task: CreateInternalTaskInputSchema,
} as const;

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
  /** Pack tools selected + invoked mid-turn (Bedrock tool_use or host routePackTool). */
  packToolsInvoked: z.array(z.string()).optional(),
});
export type TurnResult = z.infer<typeof TurnResultSchema>;

export const AgentBudgetSchema = z.object({
  maxToolCalls: z.number().int().positive().default(6),
  maxLlmCalls: z.number().int().positive().default(3),
  maxTokens: z.number().int().positive().default(8000),
  wallClockMs: z.number().int().positive().default(30_000),
});
export type AgentBudget = z.infer<typeof AgentBudgetSchema>;
