import type { PackToolSpec } from "@ai-employee/foundation-contracts";
import type { FoundationHitlBridge } from "../foundation/hitl-bridge.js";
import type { FoundationToolInvoker } from "../foundation/outbound.js";
import type { PmsConnector } from "../pms/connector.js";
import {
  ArrearsSoftCollectInputSchema,
  runArrearsSoftCollect,
} from "../workflows/arrears-soft-collect.js";
import {
  EnquiryIntakeInputSchema,
  runEnquiryIntake,
} from "../workflows/enquiry-intake.js";
import {
  MaintenanceNoteInputSchema,
  runMaintenanceNoteCreate,
} from "../workflows/maintenance-note.js";

/**
 * Opaque tool specs advertised on PackRegistration.
 * Foundation stores names/descriptions only — handlers stay pack-local.
 */
/** JSON Schema shapes for Bedrock Converse toolConfig (opaque to Foundation). */
const ENQUIRY_INTAKE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    officeId: { type: "string" },
    subject: { type: "string" },
    body: { type: "string" },
    channel: { type: "string" },
    customerRef: { type: "string" },
    dedupeKey: { type: "string" },
  },
  required: ["officeId", "subject", "body"],
  additionalProperties: true,
};

const MAINTENANCE_NOTE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    officeId: { type: "string" },
    enquiryId: { type: "string" },
    body: { type: "string" },
    estimatedSpendAud: { type: "number" },
  },
  required: ["officeId", "enquiryId", "body"],
  additionalProperties: true,
};

const ARREARS_SOFT_COLLECT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    officeId: { type: "string" },
    caseId: { type: "string" },
    tenancyRef: { type: "string" },
    inboundText: { type: "string" },
    channel: { type: "string" },
    estimatedSpendAud: { type: "number" },
  },
  required: ["officeId", "tenancyRef", "inboundText"],
  additionalProperties: true,
};

export const PROPERTY_OFFICE_TOOL_SPECS: PackToolSpec[] = [
  {
    name: "enquiry_intake",
    description:
      "Classify and log an inbound Property Office enquiry into the PMS (mock).",
    inputSchema: ENQUIRY_INTAKE_SCHEMA,
  },
  {
    name: "maintenance_note_create",
    description:
      "Create a maintenance note on a PMS enquiry; HITL spend-cap gate when over threshold (host injects Foundation takeover bridge).",
    inputSchema: MAINTENANCE_NOTE_SCHEMA,
  },
  {
    name: "arrears_soft_collect",
    description:
      "Soft-collect arrears: mock PMS balance read, hardship stop, HITL spend gate (host Foundation takeover), Foundation send_channel enqueue when caseId set.",
    inputSchema: ARREARS_SOFT_COLLECT_SCHEMA,
  },
  {
    name: "pms_read_enquiry",
    description: "Read an enquiry from the connected PMS (mock).",
    inputSchema: {
      type: "object",
      properties: { enquiryId: { type: "string" } },
      required: ["enquiryId"],
      additionalProperties: true,
    },
  },
  {
    name: "pms_read_balance",
    description: "Read a tenancy ledger balance from the connected PMS (mock).",
    inputSchema: {
      type: "object",
      properties: { tenancyRef: { type: "string" } },
      required: ["tenancyRef"],
      additionalProperties: true,
    },
  },
  {
    name: "pms_create_note",
    description: "Create a note on a PMS enquiry (mock).",
    inputSchema: {
      type: "object",
      properties: {
        enquiryId: { type: "string" },
        body: { type: "string" },
        kind: { type: "string" },
        estimatedSpendAud: { type: "number" },
        dedupeKey: { type: "string" },
      },
      required: ["enquiryId", "body"],
      additionalProperties: true,
    },
  },
];

export type PackToolHandler = (
  input: Record<string, unknown>,
) => Promise<unknown>;

export type PropertyOfficeToolHandlerOptions = {
  /** Optional Foundation ToolBus invoker for send_channel / escalate. */
  foundationTools?: FoundationToolInvoker;
  /** Optional Foundation HITL bridge for spend-cap takeover/release. */
  hitl?: FoundationHitlBridge;
};

/**
 * Build pack-local tool handlers bound to a {@link PmsConnector}.
 * Host binds these onto ToolBus via packs-boot when employee.packId matches.
 */
export function createPropertyOfficeToolHandlers(
  pms: PmsConnector,
  options: PropertyOfficeToolHandlerOptions = {},
): Record<string, PackToolHandler> {
  return {
    enquiry_intake: async (input) => {
      const parsed = EnquiryIntakeInputSchema.parse(input);
      return runEnquiryIntake(pms, parsed);
    },
    maintenance_note_create: async (input) => {
      const parsed = MaintenanceNoteInputSchema.parse(input);
      return runMaintenanceNoteCreate(pms, parsed, { hitl: options.hitl });
    },
    arrears_soft_collect: async (input) => {
      const parsed = ArrearsSoftCollectInputSchema.parse(input);
      return runArrearsSoftCollect(pms, parsed, {
        foundationTools: options.foundationTools,
        hitl: options.hitl,
      });
    },
    pms_read_enquiry: async (input) => {
      const enquiryId = String(input.enquiryId ?? "");
      if (!enquiryId) throw new Error("pms_read_enquiry: enquiryId required");
      return pms.readEnquiry(enquiryId);
    },
    pms_read_balance: async (input) => {
      const tenancyRef = String(input.tenancyRef ?? "");
      if (!tenancyRef) throw new Error("pms_read_balance: tenancyRef required");
      return pms.readBalance(tenancyRef);
    },
    pms_create_note: async (input) => {
      const enquiryId = String(input.enquiryId ?? "");
      const body = String(input.body ?? "");
      if (!enquiryId || !body) {
        throw new Error("pms_create_note: enquiryId and body required");
      }
      const kind =
        input.kind === "maintenance"
          ? "maintenance"
          : input.kind === "arrears"
            ? "arrears"
            : "general";
      return pms.createNote({
        enquiryId,
        body,
        kind,
        estimatedSpendAud:
          typeof input.estimatedSpendAud === "number"
            ? input.estimatedSpendAud
            : undefined,
        dedupeKey:
          typeof input.dedupeKey === "string" ? input.dedupeKey : undefined,
      });
    },
  };
}
