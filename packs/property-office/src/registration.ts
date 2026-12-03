import {
  registerPack,
  type PackRegistration,
} from "@ai-employee/foundation-contracts";
import { PROPERTY_OFFICE_TOOL_SPECS } from "./tools/pack-tools.js";

export const PROPERTY_OFFICE_PACK_ID = "property-office";

/**
 * PackRegistration for Property Office (M1-V: enquiry + maintenance + arrears).
 * Domain PMS types stay in this pack; Foundation only sees opaque registration.
 * Live vendor (PropertyMe vs Console Cloud) is TBD — mock PMS only for now.
 */
export function createPropertyOfficePackRegistration(
  options: { enabled?: boolean } = {},
): PackRegistration {
  return {
    id: PROPERTY_OFFICE_PACK_ID,
    name: "Property Office",
    enabled: options.enabled ?? true,
    tools: PROPERTY_OFFICE_TOOL_SPECS,
    systemClients: {
      pms: {
        kind: "mock",
        /** Candidates for first live SOR — not chosen yet. */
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
