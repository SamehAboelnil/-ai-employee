import type {
  CreatePmsEnquiryInput,
  CreatePmsNoteInput,
  PmsEnquiry,
  PmsNote,
} from "./types.js";

/**
 * Vendor-neutral PMS connector for the Property Office pack.
 *
 * First live vendor is TBD (PropertyMe vs Console Cloud) — see assumptions doc.
 * Pack code must talk to this interface only; no vendor SDK types leak upward.
 */
export interface PmsConnector {
  /** Read a single enquiry / inbound request from the PMS. */
  readEnquiry(enquiryId: string): Promise<PmsEnquiry | null>;

  /** Create / log an inbound enquiry in the PMS. */
  createEnquiry(input: CreatePmsEnquiryInput): Promise<PmsEnquiry>;

  /** Create a note on an enquiry (general or maintenance). */
  createNote(input: CreatePmsNoteInput): Promise<PmsNote>;
}
