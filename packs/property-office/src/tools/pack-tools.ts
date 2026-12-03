import type { PackToolSpec } from "@ai-employee/foundation-contracts";
import type { PmsConnector } from "../pms/connector.js";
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
export const PROPERTY_OFFICE_TOOL_SPECS: PackToolSpec[] = [
  {
    name: "enquiry_intake",
    description:
      "Classify and log an inbound Property Office enquiry into the PMS (mock).",
  },
  {
    name: "maintenance_note_create",
    description:
      "Create a maintenance note on a PMS enquiry; HITL spend-cap stub when over threshold.",
  },
  {
    name: "pms_read_enquiry",
    description: "Read an enquiry from the connected PMS (mock).",
  },
  {
    name: "pms_create_note",
    description: "Create a note on a PMS enquiry (mock).",
  },
];

export type PackToolHandler = (
  input: Record<string, unknown>,
) => Promise<unknown>;

/**
 * Build pack-local tool handlers bound to a {@link PmsConnector}.
 * Not registered on Foundation ToolBus (that bus is foundation-only).
 */
export function createPropertyOfficeToolHandlers(
  pms: PmsConnector,
): Record<string, PackToolHandler> {
  return {
    enquiry_intake: async (input) => {
      const parsed = EnquiryIntakeInputSchema.parse(input);
      return runEnquiryIntake(pms, parsed);
    },
    maintenance_note_create: async (input) => {
      const parsed = MaintenanceNoteInputSchema.parse(input);
      return runMaintenanceNoteCreate(pms, parsed);
    },
    pms_read_enquiry: async (input) => {
      const enquiryId = String(input.enquiryId ?? "");
      if (!enquiryId) throw new Error("pms_read_enquiry: enquiryId required");
      return pms.readEnquiry(enquiryId);
    },
    pms_create_note: async (input) => {
      const enquiryId = String(input.enquiryId ?? "");
      const body = String(input.body ?? "");
      if (!enquiryId || !body) {
        throw new Error("pms_create_note: enquiryId and body required");
      }
      return pms.createNote({
        enquiryId,
        body,
        kind: input.kind === "maintenance" ? "maintenance" : "general",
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
