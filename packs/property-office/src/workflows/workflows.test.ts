import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MockPmsConnector } from "../pms/mock.js";
import {
  classifyEnquiryIntent,
  runEnquiryIntake,
} from "./enquiry-intake.js";
import { resolveSpendApproval } from "./hitl.js";
import { runMaintenanceNoteCreate } from "./maintenance-note.js";

describe("property-office enquiry intake workflow", () => {
  it("classifies maintenance vs sensitive vs general", () => {
    assert.equal(
      classifyEnquiryIntent("Leak", "Hot water leaking in bathroom"),
      "maintenance",
    );
    assert.equal(
      classifyEnquiryIntent("Help", "Hardship — cannot pay rent this month"),
      "sensitive",
    );
    assert.equal(
      classifyEnquiryIntent("Hours", "What time does the office open?"),
      "general",
    );
  });

  it("logs enquiry and routes maintenance next step", async () => {
    const pms = new MockPmsConnector({ enquiries: [] });
    const result = await runEnquiryIntake(pms, {
      officeId: "office-1",
      subject: "Blocked drain",
      body: "Kitchen drain is blocked",
      channel: "email",
      dedupeKey: "wf-enq-1",
    });
    assert.equal(result.workflow, "enquiry_intake");
    assert.equal(result.intent, "maintenance");
    assert.equal(result.next, "start_maintenance");
    assert.equal(result.enquiry.externalRef, "mock:enq:wf-enq-1");
  });
});

describe("property-office maintenance note + HITL stub", () => {
  it("creates note when within spend cap", async () => {
    const pms = new MockPmsConnector();
    const seed = (await pms.listEnquiries())[0]!;
    const result = await runMaintenanceNoteCreate(pms, {
      enquiryId: seed.id,
      body: "Trade quote accepted under cap",
      estimatedSpendAud: 200,
      spendCapAud: 500,
      dedupeKey: "wf-note-under",
    });
    assert.equal(result.status, "created");
    assert.equal(result.approval.required, false);
    assert.equal(result.note?.kind, "maintenance");
  });

  it("auto-approves over-cap spend via HITL stub", async () => {
    const pms = new MockPmsConnector();
    const seed = (await pms.listEnquiries())[0]!;
    const result = await runMaintenanceNoteCreate(pms, {
      enquiryId: seed.id,
      body: "Emergency plumber — over cap",
      estimatedSpendAud: 900,
      spendCapAud: 500,
      autoApprove: true,
      dedupeKey: "wf-note-over",
    });
    assert.equal(result.status, "created");
    assert.equal(result.approval.required, true);
    assert.equal(result.approval.approved, true);
    assert.equal(result.approval.reason, "stub_auto_approved");
  });

  it("leaves note pending when HITL stub declines auto-approve", async () => {
    const pms = new MockPmsConnector();
    const seed = (await pms.listEnquiries())[0]!;
    const result = await runMaintenanceNoteCreate(pms, {
      enquiryId: seed.id,
      body: "Awaiting PM spend approval",
      estimatedSpendAud: 1200,
      spendCapAud: 500,
      autoApprove: false,
      dedupeKey: "wf-note-pending",
    });
    assert.equal(result.status, "pending_approval");
    assert.equal(result.note, null);
    assert.equal(result.approval.approved, false);
    assert.equal(pms.listNotes().length, 0);
  });

  it("resolveSpendApproval within cap does not require HITL", () => {
    const result = resolveSpendApproval({
      kind: "spend_cap",
      estimatedSpendAud: 50,
      spendCapAud: 500,
    });
    assert.equal(result.required, false);
    assert.equal(result.approved, true);
    assert.equal(result.mode, "stub");
  });
});
