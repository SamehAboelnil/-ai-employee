import { randomUUID } from "node:crypto";
import type { PmsConnector } from "./connector.js";
import type {
  CreatePmsEnquiryInput,
  CreatePmsNoteInput,
  PmsEnquiry,
  PmsNote,
} from "./types.js";

const DEFAULT_OFFICE_ID = "00000000-0000-4000-8000-000000000001";

const DEFAULT_ENQUIRY: PmsEnquiry = {
  id: "enq_mock_1",
  officeId: DEFAULT_OFFICE_ID,
  subject: "Mock enquiry — after-hours leak",
  body: "In-memory mock PMS — no vendor wired (PropertyMe vs Console Cloud TBD).",
  status: "open",
  intent: "maintenance",
  channel: "sms",
  customerRef: "tenant:mock-1",
  externalRef: "mock:enq_1",
  createdAt: "2026-01-01T00:00:00.000Z",
};

export type MockPmsSeed = {
  enquiries?: PmsEnquiry[];
};

/**
 * In-memory mock PMS for local/CI. Implements {@link PmsConnector}.
 * Not PropertyMe or Console Cloud — vendor still TBD.
 */
export class MockPmsConnector implements PmsConnector {
  private enquiries = new Map<string, PmsEnquiry>();
  private notes: PmsNote[] = [];
  private enquiryByDedupe = new Map<string, string>();
  private noteByDedupe = new Map<string, string>();

  constructor(seed: MockPmsSeed = {}) {
    const initial = seed.enquiries ?? [DEFAULT_ENQUIRY];
    for (const enquiry of initial) {
      this.enquiries.set(enquiry.id, { ...enquiry });
    }
  }

  async readEnquiry(enquiryId: string): Promise<PmsEnquiry | null> {
    const row = this.enquiries.get(enquiryId);
    return row ? { ...row } : null;
  }

  async createEnquiry(input: CreatePmsEnquiryInput): Promise<PmsEnquiry> {
    if (input.dedupeKey) {
      const existingId = this.enquiryByDedupe.get(input.dedupeKey);
      if (existingId) {
        const existing = this.enquiries.get(existingId);
        if (existing) return { ...existing };
      }
    }

    const enquiry: PmsEnquiry = {
      id: randomUUID(),
      officeId: input.officeId,
      subject: input.subject,
      body: input.body,
      status: "open",
      intent: input.intent ?? "unknown",
      channel: input.channel,
      customerRef: input.customerRef,
      externalRef: input.dedupeKey
        ? `mock:enq:${input.dedupeKey}`
        : undefined,
      createdAt: new Date().toISOString(),
    };
    this.enquiries.set(enquiry.id, enquiry);
    if (input.dedupeKey) {
      this.enquiryByDedupe.set(input.dedupeKey, enquiry.id);
    }
    return { ...enquiry };
  }

  async createNote(input: CreatePmsNoteInput): Promise<PmsNote> {
    if (input.dedupeKey) {
      const existingId = this.noteByDedupe.get(input.dedupeKey);
      if (existingId) {
        const existing = this.notes.find((n) => n.id === existingId);
        if (existing) return { ...existing };
      }
    }

    const enquiry = this.enquiries.get(input.enquiryId);
    if (!enquiry) {
      throw new Error(`PMS mock: unknown enquiry ${input.enquiryId}`);
    }

    const note: PmsNote = {
      id: randomUUID(),
      enquiryId: input.enquiryId,
      body: input.body,
      createdAt: new Date().toISOString(),
      kind: input.kind ?? "general",
      estimatedSpendAud: input.estimatedSpendAud,
      externalRef: input.dedupeKey
        ? `mock:note:${input.dedupeKey}`
        : undefined,
    };
    this.notes.push(note);
    if (input.dedupeKey) {
      this.noteByDedupe.set(input.dedupeKey, note.id);
    }
    return { ...note };
  }

  /** Test helper */
  listEnquiries(): PmsEnquiry[] {
    return [...this.enquiries.values()].map((e) => ({ ...e }));
  }

  /** Test helper */
  listNotes(): PmsNote[] {
    return this.notes.map((n) => ({ ...n }));
  }
}

export function createMockPmsConnector(seed?: MockPmsSeed): MockPmsConnector {
  return new MockPmsConnector(seed);
}
