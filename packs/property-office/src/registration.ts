import {
  registerPack,
  type PackRegistration,
} from "@ai-employee/foundation-contracts";

export const PROPERTY_OFFICE_PACK_ID = "property-office";

/**
 * PackRegistration for Property Office (M1-V scaffold).
 * Domain PMS types stay in this pack; Foundation only sees opaque registration.
 * Live vendor (PropertyMe vs Console Cloud) is TBD — stub only for now.
 */
export function createPropertyOfficePackRegistration(
  options: { enabled?: boolean } = {},
): PackRegistration {
  return {
    id: PROPERTY_OFFICE_PACK_ID,
    name: "Property Office",
    enabled: options.enabled ?? true,
    tools: [
      {
        name: "pms_read_enquiry",
        description: "Read an enquiry from the connected PMS (stub).",
      },
      {
        name: "pms_create_note",
        description: "Create a note on a PMS enquiry (stub).",
      },
    ],
    systemClients: {
      pms: {
        kind: "stub",
        /** Candidates for first live SOR — not chosen yet. */
        vendorCandidates: ["propertyme", "console-cloud"],
        operations: ["readEnquiry", "createNote"],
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
