import type { WorkflowTemplate } from "@ai-employee/foundation-contracts";
import { PROPERTY_OFFICE_PACK_ID } from "./registration.js";

/**
 * Pack-contributed workflow templates (Property Office examples).
 * Served via packs-boot — keeps vertical wording out of foundation-* / apps source.
 */
export function listPropertyOfficeWorkflowTemplates(): WorkflowTemplate[] {
  return [
    {
      key: "property-office.after_hours_escalate",
      name: "After-hours escalate (Property)",
      description:
        "Outside hours: acknowledge the tenant/owner contact and escalate to the Boss.",
      source: `pack:${PROPERTY_OFFICE_PACK_ID}`,
      bindToPackId: PROPERTY_OFFICE_PACK_ID,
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
          body: "Thanks for contacting the office after hours. I'm escalating this so a property manager can follow up when we reopen.",
        },
        { id: "esc", type: "escalate", reason: "other" },
      ],
      enabledByDefault: false,
    },
    {
      key: "property-office.maintenance_spend_hitl",
      name: "Maintenance triage → quote cap HITL",
      description:
        "On repair/leak/quote language, open a maintenance note then pause for spend approval when over cap.",
      source: `pack:${PROPERTY_OFFICE_PACK_ID}`,
      bindToPackId: PROPERTY_OFFICE_PACK_ID,
      trigger: {
        kind: "intent_keyword",
        keywords: ["leak", "repair", "broken", "maintenance", "quote", "plumber"],
      },
      steps: [
        {
          id: "note",
          type: "invoke_tool",
          tool: "maintenance_note_create",
          toolInput: {
            body: "Workflow triage: maintenance intake from inbound.",
            estimatedCostAud: 750,
          },
        },
        {
          id: "msg",
          type: "message_template",
          body: "I've logged the maintenance details. Spend over the office cap needs human approval — pausing for the Boss.",
        },
        { id: "hitl", type: "hitl_approve", reason: "spend_cap" },
      ],
      guardrails: { spendCapAud: 500 },
      // Off by default so pack keyword routing / evals keep owning those phrases.
      enabledByDefault: false,
    },
    {
      key: "property-office.arrears_soft_sequence",
      name: "Arrears soft sequence",
      description:
        "Soft reminder path via arrears_soft_collect; hardship language stops and escalates. Wait step is a stub in Must.",
      source: `pack:${PROPERTY_OFFICE_PACK_ID}`,
      bindToPackId: PROPERTY_OFFICE_PACK_ID,
      trigger: {
        kind: "intent_keyword",
        keywords: ["rent", "overdue", "arrears", "balance", "payment reminder"],
      },
      steps: [
        {
          id: "soft",
          type: "invoke_tool",
          tool: "arrears_soft_collect",
          toolInput: { dedupeKey: "workflow-arrears-soft" },
        },
        { id: "wait", type: "wait", waitMinutes: 1440 },
        {
          id: "follow",
          type: "message_template",
          body: "Friendly reminder: please get in touch if you need a payment plan. Hardship or disputes go to a human.",
          channelHint: "sms",
        },
      ],
      enabledByDefault: false,
    },
    {
      key: "property-office.enquiry_kb_sms",
      name: "New enquiry → KB then SMS confirm",
      description:
        "Enquiry intake tool + handbook retrieve + confirm message (portal/SMS hint).",
      source: `pack:${PROPERTY_OFFICE_PACK_ID}`,
      bindToPackId: PROPERTY_OFFICE_PACK_ID,
      trigger: {
        kind: "intent_keyword",
        keywords: ["enquiry", "new tenant", "owner question", "general enquiry"],
      },
      steps: [
        { id: "kb", type: "retrieve" },
        {
          id: "intake",
          type: "invoke_tool",
          tool: "enquiry_intake",
          toolInput: {},
        },
        {
          id: "confirm",
          type: "message_template",
          body: "Thanks — I've logged your enquiry and checked our handbook. You'll get a confirmation on this channel shortly.",
          channelHint: "sms",
        },
      ],
      enabledByDefault: false,
    },
  ];
}
