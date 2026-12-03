import {
  registerPack,
  type PackRegistration,
} from "@ai-employee/foundation-contracts";
import { PROPERTY_OFFICE_TOOL_SPECS } from "./tools/pack-tools.js";

export const PROPERTY_OFFICE_PACK_ID = "property-office";

/**
 * PackRegistration for Property Office (M1-V: enquiry + maintenance + arrears).
 * Domain PMS types stay in this pack; Foundation only sees opaque registration.
 * Default runtime remains MockPmsConnector; PropertyMe is the first live SOR
 * (select via PMS_MODE=fixture|propertyme).
 */
export function createPropertyOfficePackRegistration(
  options: { enabled?: boolean } = {},
): PackRegistration {
  return {
    id: PROPERTY_OFFICE_PACK_ID,
    name: "Property Office",
    enabled: options.enabled ?? true,
    description:
      "Enquiry intake, maintenance notes, and soft arrears reminders for a property management office (mock SOR; PropertyMe adapter available).",
    defaultJobScope:
      "Handle inbound enquiries, maintenance notes, and soft arrears reminders from the office knowledge base. Log enquiries, refuse when unknown, stop on hardship/dispute, escalate spend over the office cap.",
    tools: PROPERTY_OFFICE_TOOL_SPECS,
    systemClients: {
      pms: {
        /** Default/CI connector kind — live selection is PMS_MODE env. */
        kind: "mock",
        modes: ["mock", "fixture", "propertyme"],
        /** First live SOR target. */
        vendor: "propertyme",
        vendorCandidates: ["propertyme", "console-cloud"],
        operations: [
          "readEnquiry",
          "createEnquiry",
          "createNote",
          "readBalance",
          "setHardshipStop",
        ],
        workflows: [
          "enquiry_intake",
          "maintenance_note_create",
          "arrears_soft_collect",
        ],
      },
    },
  };
}

/** Register this pack into the Foundation PackRegistration registry. */
export function registerPropertyOfficePack(
  options: { enabled?: boolean } = {},
): PackRegistration {
  return registerPack(createPropertyOfficePackRegistration(options));
}
