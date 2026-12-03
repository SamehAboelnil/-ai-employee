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
import { StubPmsConnector } from "./pms/stub.js";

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
    assert.ok(packs[0]?.tools?.some((t) => t.name === "pms_read_enquiry"));
    assert.ok(packs[0]?.tools?.some((t) => t.name === "pms_create_note"));
    const pms = packs[0]?.systemClients?.pms as
      | { kind?: string; vendorCandidates?: string[] }
      | undefined;
    assert.equal(pms?.kind, "stub");
    assert.deepEqual(pms?.vendorCandidates, ["propertyme", "console-cloud"]);
  });

  it("stub PMS can read enquiry and create note", async () => {
    const pms = new StubPmsConnector();
    const enquiry = await pms.readEnquiry("enq_stub_1");
    assert.ok(enquiry);
    assert.equal(enquiry.status, "open");

    const note = await pms.createNote({
      enquiryId: enquiry.id,
      body: "Logged via Property Office stub",
      dedupeKey: "test-1",
    });
    assert.equal(note.enquiryId, enquiry.id);
    assert.match(note.body, /stub/i);
    assert.equal(pms.listNotes().length, 1);
  });
});
