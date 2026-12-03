import { randomUUID } from "node:crypto";
import type { PmsConnector } from "./connector.js";
import type { CreatePmsNoteInput, PmsEnquiry, PmsNote } from "./types.js";

const DEFAULT_ENQUIRY: PmsEnquiry = {
  id: "enq_stub_1",
  officeId: "00000000-0000-4000-8000-000000000001",
  subject: "Stub enquiry",
  body: "In-memory PMS stub — no vendor wired.",
  status: "open",
  externalRef: "stub:enq_1",
};

/**
 * In-memory PMS stub for local/CI. Not PropertyMe or Console Cloud.
 */
export class StubPmsConnector implements PmsConnector {
  private enquiries = new Map<string, PmsEnquiry>([
    [DEFAULT_ENQUIRY.id, DEFAULT_ENQUIRY],
  ]);
  private notes: PmsNote[] = [];

  async readEnquiry(enquiryId: string): Promise<PmsEnquiry | null> {
    return this.enquiries.get(enquiryId) ?? null;
  }

  async createNote(input: CreatePmsNoteInput): Promise<PmsNote> {
    const enquiry = this.enquiries.get(input.enquiryId);
    if (!enquiry) {
      throw new Error(`PMS stub: unknown enquiry ${input.enquiryId}`);
    }
    const note: PmsNote = {
      id: randomUUID(),
      enquiryId: input.enquiryId,
      body: input.body,
      createdAt: new Date().toISOString(),
      externalRef: input.dedupeKey
        ? `stub:note:${input.dedupeKey}`
        : undefined,
    };
    this.notes.push(note);
    return note;
  }

  /** Test helper */
  listNotes(): PmsNote[] {
    return this.notes.slice();
  }
}

export function createStubPmsConnector(): PmsConnector {
  return new StubPmsConnector();
}
