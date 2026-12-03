import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  loadPacks,
  resetPackRegistry,
} from "@ai-employee/foundation-contracts";
import {
  PROPERTY_OFFICE_PACK_ID,
  registerPropertyOfficePack,
} from "./registration.js";
import { MockPmsConnector } from "./pms/mock.js";
import { createPropertyOfficeToolHandlers } from "./tools/pack-tools.js";

describe("property-office pack registration", () => {
  beforeEach(() => {
    resetPackRegistry();
  });

  it("registers via PackRegistration and appears in loadPacks", () => {
    assert.deepEqual(loadPacks(), []);

    const registered = registerPropertyOfficePack();
    assert.equal(registered.id, PROPERTY_OFFICE_PACK_ID);
    assert.equal(registered.enabled, true);

    const packs = loadPacks();
    assert.equal(packs.length, 1);
    assert.equal(packs[0]?.id, PROPERTY_OFFICE_PACK_ID);
    assert.equal(packs[0]?.name, "Property Office");
    assert.ok(packs[0]?.tools?.some((t) => t.name === "enquiry_intake"));
    assert.ok(
      packs[0]?.tools?.some((t) => t.name === "maintenance_note_create"),
    );
    assert.ok(packs[0]?.tools?.some((t) => t.name === "pms_read_enquiry"));
    assert.ok(packs[0]?.tools?.some((t) => t.name === "pms_create_note"));
    const pms = packs[0]?.systemClients?.pms as
      | {
          kind?: string;
          vendorCandidates?: string[];
          workflows?: string[];
        }
      | undefined;
    assert.equal(pms?.kind, "mock");
    assert.deepEqual(pms?.vendorCandidates, ["propertyme", "console-cloud"]);
    assert.deepEqual(pms?.workflows, [
      "enquiry_intake",
      "maintenance_note_create",
    ]);
  });

  it("mock PMS can create enquiry, read, and create note", async () => {
    const pms = new MockPmsConnector({ enquiries: [] });
    const created = await pms.createEnquiry({
      officeId: "office-1",
      subject: "General question",
      body: "What are office hours?",
      intent: "general",
      dedupeKey: "enq-1",
    });
    assert.equal(created.status, "open");

    const enquiry = await pms.readEnquiry(created.id);
    assert.ok(enquiry);
    assert.equal(enquiry.subject, "General question");

    const note = await pms.createNote({
      enquiryId: enquiry.id,
      body: "Logged via Property Office mock",
      dedupeKey: "note-1",
    });
    assert.equal(note.enquiryId, enquiry.id);
    assert.match(note.body, /mock/i);
    assert.equal(pms.listNotes().length, 1);

    // Idempotent create by dedupeKey
    const again = await pms.createEnquiry({
      officeId: "office-1",
      subject: "General question",
      body: "What are office hours?",
      dedupeKey: "enq-1",
    });
    assert.equal(again.id, created.id);
  });

  it("tool handlers invoke enquiry and maintenance workflows", async () => {
    const pms = new MockPmsConnector({ enquiries: [] });
    const tools = createPropertyOfficeToolHandlers(pms);

    const intake = (await tools.enquiry_intake!({
      officeId: "office-1",
      subject: "Kitchen leak",
      body: "Water leaking under the sink",
      channel: "sms",
      customerRef: "tenant:42",
      dedupeKey: "tool-enq-1",
    })) as {
      intent: string;
      next: string;
      enquiry: { id: string };
    };
    assert.equal(intake.intent, "maintenance");
    assert.equal(intake.next, "start_maintenance");

    const maint = (await tools.maintenance_note_create!({
      enquiryId: intake.enquiry.id,
      body: "Opened maintenance note for kitchen leak",
      estimatedSpendAud: 120,
      spendCapAud: 500,
      dedupeKey: "tool-note-1",
    })) as { status: string; note: { kind?: string } | null };
    assert.equal(maint.status, "created");
    assert.equal(maint.note?.kind, "maintenance");
  });
});
