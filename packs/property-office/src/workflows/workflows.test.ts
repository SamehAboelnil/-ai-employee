import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoundationToolInvoker } from "../foundation/outbound.js";
import { MockPmsConnector } from "../pms/mock.js";
import {
  detectHardshipStop,
  runArrearsSoftCollect,
} from "./arrears-soft-collect.js";
import {
  classifyEnquiryIntent,
  runEnquiryIntake,
} from "./enquiry-intake.js";
import { resolveSpendApproval } from "./hitl.js";
import { runMaintenanceNoteCreate } from "./maintenance-note.js";

const OFFICE_ID = "00000000-0000-4000-8000-000000000001";
const CASE_ID = "00000000-0000-4000-8000-0000000000aa";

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

describe("property-office arrears soft-collection", () => {
  it("detects hardship keywords", () => {
    assert.equal(detectHardshipStop("I am in hardship and cannot pay"), true);
    assert.equal(detectHardshipStop("Payment plan please"), true);
    assert.equal(detectHardshipStop("Will pay tomorrow"), false);
  });

  it("reads mock balance and logs reminder when foundation tools absent", async () => {
    const pms = new MockPmsConnector();
    const result = await runArrearsSoftCollect(pms, {
      tenancyRef: "tenancy:mock-1",
      officeId: OFFICE_ID,
      reminderBody: "Rent reminder — please contact the office.",
      estimatedSpendAud: 2,
      dedupeKey: "arrears-1",
    });
    assert.equal(result.status, "reminder_logged_only");
    assert.equal(result.outbound?.via, "unavailable");
    assert.equal(result.note?.kind, "arrears");
    assert.equal(result.hardshipStop, false);
    assert.equal(result.balance.amountDueAud, 850);
  });

  it("enqueues via Foundation send_channel when invoker present", async () => {
    const pms = new MockPmsConnector();
    const calls: { name: string; input: Record<string, unknown> }[] = [];
    const foundationTools: FoundationToolInvoker = {
      async invoke(name, input) {
        calls.push({ name, input });
        return { ok: true, tool: name };
      },
    };

    const result = await runArrearsSoftCollect(
      pms,
      {
        tenancyRef: "tenancy:mock-1",
        officeId: OFFICE_ID,
        caseId: CASE_ID,
        reminderBody: "Approved soft reminder",
        estimatedSpendAud: 1,
        channel: "sms",
        dedupeKey: "arrears-send",
      },
      { foundationTools },
    );

    assert.equal(result.status, "reminder_enqueued");
    assert.equal(result.outbound?.via, "send_channel");
    assert.equal(calls[0]?.name, "send_channel");
    assert.equal(calls[0]?.input.caseId, CASE_ID);
    assert.equal(result.note?.kind, "arrears");
  });

  it("stops on hardship and sets PMS flag", async () => {
    const pms = new MockPmsConnector();
    const calls: string[] = [];
    const foundationTools: FoundationToolInvoker = {
      async invoke(name) {
        calls.push(name);
        return { ok: true };
      },
    };

    const result = await runArrearsSoftCollect(
      pms,
      {
        tenancyRef: "tenancy:mock-1",
        officeId: OFFICE_ID,
        caseId: CASE_ID,
        inboundText: "We are in financial difficulty / hardship",
        dedupeKey: "arrears-hardship",
      },
      { foundationTools },
    );

    assert.equal(result.status, "stopped_hardship");
    assert.equal(result.hardshipStop, true);
    assert.equal(result.balance.hardshipStop, true);
    assert.ok(result.note?.body.includes("hardship"));
    assert.deepEqual(calls, [
      "send_channel",
      "escalate_human",
      "create_internal_task",
    ]);

    const again = await runArrearsSoftCollect(pms, {
      tenancyRef: "tenancy:mock-1",
      officeId: OFFICE_ID,
      dedupeKey: "arrears-hardship-2",
    });
    assert.equal(again.status, "stopped_hardship");
  });

  it("pending HITL spend approval blocks enqueue and note", async () => {
    const pms = new MockPmsConnector();
    const result = await runArrearsSoftCollect(pms, {
      tenancyRef: "tenancy:mock-1",
      officeId: OFFICE_ID,
      estimatedSpendAud: 900,
      spendCapAud: 500,
      autoApprove: false,
      dedupeKey: "arrears-pending",
    });
    assert.equal(result.status, "pending_approval");
    assert.equal(result.note, null);
    assert.equal(result.outbound, null);
    assert.equal(pms.listNotes().length, 0);
  });

  it("skips when balance not in arrears", async () => {
    const pms = new MockPmsConnector({
      balances: [
        {
          tenancyRef: "tenancy:clear",
          officeId: OFFICE_ID,
          amountDueAud: 0,
          daysOverdue: 0,
          currency: "AUD",
          asOf: "2026-01-01T00:00:00.000Z",
          hardshipStop: false,
          enquiryId: "enq_mock_1",
        },
      ],
    });
    const result = await runArrearsSoftCollect(pms, {
      tenancyRef: "tenancy:clear",
      officeId: OFFICE_ID,
    });
    assert.equal(result.status, "skipped_no_arrears");
  });
});
