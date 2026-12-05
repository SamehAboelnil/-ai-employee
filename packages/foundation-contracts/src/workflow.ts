import { z } from "zod";
import { EscalationReasonSchema } from "./escalation.js";

/**
 * Office-bound configurable workflows (Foundation-safe playbooks).
 * Not a Zapier clone: steps are allowlisted; tools must already be on ToolBus.
 * Bound to office/hire via Admin API — never silent learning from chat.
 */

export const WorkflowTriggerKindSchema = z.enum([
  "intent_keyword",
  "case_channel",
  "empty_retrieve",
  "after_hours",
]);
export type WorkflowTriggerKind = z.infer<typeof WorkflowTriggerKindSchema>;

export const WorkflowTriggerSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("intent_keyword"),
    keywords: z.array(z.string().min(1).max(80)).min(1).max(24),
    channels: z.array(z.string().min(1)).max(8).optional(),
  }),
  z.object({
    kind: z.literal("case_channel"),
    channels: z.array(z.string().min(1)).min(1).max(8),
  }),
  z.object({
    kind: z.literal("empty_retrieve"),
  }),
  z.object({
    kind: z.literal("after_hours"),
    timezone: z.string().min(1).max(80).default("Australia/Sydney"),
    startHour: z.number().int().min(0).max(23).default(9),
    endHour: z.number().int().min(0).max(23).default(17),
    /** Optional channel filter (same as intent). */
    channels: z.array(z.string().min(1)).max(8).optional(),
  }),
]);
export type WorkflowTrigger = z.infer<typeof WorkflowTriggerSchema>;

export const WorkflowStepTypeSchema = z.enum([
  "retrieve",
  "invoke_tool",
  "message_template",
  "wait",
  "escalate",
  "hitl_approve",
  "set_guardrail",
]);
export type WorkflowStepType = z.infer<typeof WorkflowStepTypeSchema>;

export const WorkflowStepSchema = z.object({
  id: z.string().min(1).max(64),
  type: WorkflowStepTypeSchema,
  /** Outbound body for message_template (supports {{employee}} placeholder). */
  body: z.string().max(4000).optional(),
  /** ToolBus / pack tool name for invoke_tool. */
  tool: z.string().min(1).max(80).optional(),
  /** Opaque JSON args for invoke_tool (officeId/caseId injected at runtime). */
  toolInput: z.record(z.unknown()).optional(),
  /** Wait stub — recorded only in Must (no real scheduler). */
  waitMinutes: z.number().int().min(0).max(10_080).optional(),
  /** Escalate / HITL reason taxonomy. */
  reason: EscalationReasonSchema.optional(),
  /** set_guardrail: optional spend hint (AUD). */
  spendCapAud: z.number().nonnegative().optional(),
  /** Optional channel hint for message_template (portal|sms|email|whatsapp). */
  channelHint: z.string().min(1).max(32).optional(),
});
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

export const WorkflowGuardrailsSchema = z.object({
  spendCapAud: z.number().nonnegative().optional(),
  timezone: z.string().min(1).max(80).optional(),
  startHour: z.number().int().min(0).max(23).optional(),
  endHour: z.number().int().min(0).max(23).optional(),
});
export type WorkflowGuardrails = z.infer<typeof WorkflowGuardrailsSchema>;

export const OfficeWorkflowSchema = z.object({
  id: z.string().uuid(),
  officeId: z.string().uuid(),
  name: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  enabled: z.boolean(),
  trigger: WorkflowTriggerSchema,
  steps: z.array(WorkflowStepSchema).min(1).max(20),
  guardrails: WorkflowGuardrailsSchema.optional(),
  /** When set, only match if hire packId equals this. */
  bindToPackId: z.string().min(1).max(120).nullable().optional(),
  /** Provenance from a seed template key. */
  templateKey: z.string().min(1).max(120).optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type OfficeWorkflow = z.infer<typeof OfficeWorkflowSchema>;

export const CreateOfficeWorkflowSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  enabled: z.boolean().optional(),
  trigger: WorkflowTriggerSchema,
  steps: z.array(WorkflowStepSchema).min(1).max(20),
  guardrails: WorkflowGuardrailsSchema.optional(),
  bindToPackId: z.string().min(1).max(120).nullable().optional(),
  templateKey: z.string().min(1).max(120).optional(),
});
export type CreateOfficeWorkflow = z.infer<typeof CreateOfficeWorkflowSchema>;

export const UpdateOfficeWorkflowSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).nullable().optional(),
  enabled: z.boolean().optional(),
  trigger: WorkflowTriggerSchema.optional(),
  steps: z.array(WorkflowStepSchema).min(1).max(20).optional(),
  guardrails: WorkflowGuardrailsSchema.nullable().optional(),
  bindToPackId: z.string().min(1).max(120).nullable().optional(),
});
export type UpdateOfficeWorkflow = z.infer<typeof UpdateOfficeWorkflowSchema>;

/** Seed / catalog template (not yet bound to an office row). */
export const WorkflowTemplateSchema = z.object({
  key: z.string().min(1).max(120),
  name: z.string().min(1).max(120),
  description: z.string().max(1000),
  /** foundation | pack:<packId> */
  source: z.string().min(1).max(160),
  bindToPackId: z.string().min(1).max(120).nullable().optional(),
  trigger: WorkflowTriggerSchema,
  steps: z.array(WorkflowStepSchema).min(1).max(20),
  guardrails: WorkflowGuardrailsSchema.optional(),
  enabledByDefault: z.boolean().optional(),
});
export type WorkflowTemplate = z.infer<typeof WorkflowTemplateSchema>;

/** Foundation-only templates — no vertical domain wording (check:forbidden). */
export function foundationWorkflowTemplates(): WorkflowTemplate[] {
  return [
    {
      key: "foundation.after_hours_escalate",
      name: "After-hours escalate",
      description:
        "Outside business hours, acknowledge and escalate to a human (HITL pause).",
      source: "foundation",
      trigger: {
        kind: "after_hours",
        timezone: "Australia/Sydney",
        startHour: 9,
        endHour: 17,
      },
      steps: [
        {
          id: "ack",
          type: "message_template",
          body: "Thanks — our office is currently closed. I'm escalating this to a human colleague who will follow up when we reopen.",
        },
        {
          id: "esc",
          type: "escalate",
          reason: "other",
        },
      ],
      // Off by default — after-hours depends on wall clock and would flake CI/smoke.
      enabledByDefault: false,
    },
    {
      key: "foundation.empty_retrieve_escalate",
      name: "Empty handbook → escalate",
      description:
        "When the handbook has no answer, escalate instead of a bare refuse.",
      source: "foundation",
      trigger: { kind: "empty_retrieve" },
      steps: [
        {
          id: "esc",
          type: "escalate",
          reason: "empty_retrieve",
        },
      ],
      enabledByDefault: false,
    },
    {
      key: "foundation.enquiry_kb_confirm",
      name: "New enquiry → handbook then confirm",
      description:
        "On enquiry-like wording, retrieve the handbook then send a short confirm.",
      source: "foundation",
      trigger: {
        kind: "intent_keyword",
        keywords: ["new enquiry", "general enquiry", "owner enquiry"],
      },
      steps: [
        { id: "kb", type: "retrieve" },
        {
          id: "confirm",
          type: "message_template",
          body: "Thanks for getting in touch — I've checked our handbook and will confirm next steps shortly. Reply if you need a human.",
          channelHint: "portal",
        },
      ],
      enabledByDefault: false,
    },
    {
      key: "foundation.spend_cap_hitl",
      name: "Quote over spend-cap → HITL",
      description:
        "On quote/spend language, open human approval (HITL) before committing spend.",
      source: "foundation",
      trigger: {
        kind: "intent_keyword",
        keywords: ["quote over cap", "spend approval please"],
      },
      steps: [
        {
          id: "cap",
          type: "set_guardrail",
          spendCapAud: 500,
        },
        {
          id: "msg",
          type: "message_template",
          body: "This looks like it may need spend approval. Pausing for a human to review.",
        },
        {
          id: "hitl",
          type: "hitl_approve",
          reason: "spend_cap",
        },
      ],
      guardrails: { spendCapAud: 500 },
      enabledByDefault: false,
    },
    {
      key: "foundation.workflow_demo_ping",
      name: "Demo workflow ping",
      description:
        "Safe demo/smoke keyword — replies from a template without stealing handbook Q&A.",
      source: "foundation",
      trigger: {
        kind: "intent_keyword",
        keywords: ["workflow-demo-ping"],
      },
      steps: [
        {
          id: "msg",
          type: "message_template",
          body: "Workflow matched: office playbook ran for this demo ping.",
        },
      ],
      enabledByDefault: true,
    },
  ];
}
