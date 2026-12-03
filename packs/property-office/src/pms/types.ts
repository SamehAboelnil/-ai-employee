/**
 * Pack-local PMS types — never import these into packages/foundation-*.
 */

export type PmsEnquiry = {
  id: string;
  officeId: string;
  subject: string;
  body: string;
  status: "open" | "closed" | "unknown";
  externalRef?: string;
};

export type PmsNote = {
  id: string;
  enquiryId: string;
  body: string;
  createdAt: string;
  externalRef?: string;
};

export type CreatePmsNoteInput = {
  enquiryId: string;
  body: string;
  /** Idempotency key for future live connectors. */
  dedupeKey?: string;
};
