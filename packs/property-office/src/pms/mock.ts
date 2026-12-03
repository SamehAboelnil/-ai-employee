import { randomUUID } from "node:crypto";
import type { PmsConnector } from "./connector.js";
import type {
  CreatePmsEnquiryInput,
  CreatePmsNoteInput,
  PmsBalance,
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

const DEFAULT_BALANCE: PmsBalance = {
  tenancyRef: "tenancy:mock-1",
  officeId: DEFAULT_OFFICE_ID,
  amountDueAud: 850,
  daysOverdue: 14,
  currency: "AUD",
  asOf: "2026-01-01T00:00:00.000Z",
  hardshipStop: false,
  customerRef: "tenant:mock-1",
  contactChannel: "sms",
  contactTo: "+61400000001",
  enquiryId: "enq_mock_1",
};

export type MockPmsSeed = {
  enquiries?: PmsEnquiry[];
  balances?: PmsBalance[];
};

/**
 * In-memory mock PMS for local/CI. Implements {@link PmsConnector}.
 * Default when `PMS_MODE=mock`. For PropertyMe-shaped offline runs use
 * `PMS_MODE=fixture` → {@link PropertyMePmsConnector}.
 */
export class MockPmsConnector implements PmsConnector {
  private enquiries = new Map<string, PmsEnquiry>();
  private notes: PmsNote[] = [];
  private balances = new Map<string, PmsBalance>();
  private enquiryByDedupe = new Map<string, string>();
  private noteByDedupe = new Map<string, string>();

  constructor(seed: MockPmsSeed = {}) {
    const initial = seed.enquiries ?? [DEFAULT_ENQUIRY];
    for (const enquiry of initial) {
      this.enquiries.set(enquiry.id, { ...enquiry });
    }
    const balanceSeed = seed.balances ?? [DEFAULT_BALANCE];
    for (const balance of balanceSeed) {
      this.balances.set(balance.tenancyRef, { ...balance });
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

  async readBalance(tenancyRef: string): Promise<PmsBalance | null> {
    const row = this.balances.get(tenancyRef);
    return row ? { ...row } : null;
  }

  async setHardshipStop(
    tenancyRef: string,
    stopped: boolean,
  ): Promise<PmsBalance> {
    const existing = this.balances.get(tenancyRef);
    if (!existing) {
      throw new Error(`PMS mock: unknown tenancy ${tenancyRef}`);
    }
    const next: PmsBalance = {
      ...existing,
      hardshipStop: stopped,
      asOf: new Date().toISOString(),
    };
    this.balances.set(tenancyRef, next);
    return { ...next };
  }

  /** Test helper */
  listEnquiries(): PmsEnquiry[] {
    return [...this.enquiries.values()].map((e) => ({ ...e }));
  }

  /** Test helper */
  listNotes(): PmsNote[] {
    return this.notes.map((n) => ({ ...n }));
  }

  /** Test helper */
  listBalances(): PmsBalance[] {
    return [...this.balances.values()].map((b) => ({ ...b }));
  }

  /** Test helper — seed or replace a balance row. */
  upsertBalance(balance: PmsBalance): void {
    this.balances.set(balance.tenancyRef, { ...balance });
  }
}

export function createMockPmsConnector(seed?: MockPmsSeed): MockPmsConnector {
  return new MockPmsConnector(seed);
}

/**
 * Per-office mock SOR for host packs-boot — seed rows use the hired office id
 * so arrears office checks and maintenance notes match the API case office.
 */
export function createOfficeScopedMockPms(officeId: string): MockPmsConnector {
  return createMockPmsConnector({
    enquiries: [{ ...DEFAULT_ENQUIRY, officeId }],
    balances: [{ ...DEFAULT_BALANCE, officeId }],
  });
}
