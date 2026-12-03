/**
 * Pack-local PMS types — never import these into packages/foundation-*.
 */

export type PmsEnquiryStatus = "open" | "closed" | "unknown";

export type PmsEnquiryIntent =
  | "general"
  | "maintenance"
  | "sensitive"
  | "unknown";

export type PmsEnquiry = {
  id: string;
  officeId: string;
  subject: string;
  body: string;
  status: PmsEnquiryStatus;
  intent?: PmsEnquiryIntent;
  channel?: string;
  customerRef?: string;
  externalRef?: string;
  createdAt?: string;
};

export type PmsNoteKind = "general" | "maintenance";

export type PmsNote = {
  id: string;
  enquiryId: string;
  body: string;
  createdAt: string;
  kind?: PmsNoteKind;
  estimatedSpendAud?: number;
  externalRef?: string;
};

export type CreatePmsEnquiryInput = {
  officeId: string;
  subject: string;
  body: string;
  intent?: PmsEnquiryIntent;
  channel?: string;
  customerRef?: string;
  /** Idempotency key for future live connectors. */
  dedupeKey?: string;
};

export type CreatePmsNoteInput = {
  enquiryId: string;
  body: string;
  kind?: PmsNoteKind;
  estimatedSpendAud?: number;
  /** Idempotency key for future live connectors. */
  dedupeKey?: string;
};
