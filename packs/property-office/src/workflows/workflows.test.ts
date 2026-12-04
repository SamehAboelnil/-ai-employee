import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createFoundationHitlBridge,
  releaseSpendHitl,
  type FoundationHitlBridge,
} from "../foundation/hitl-bridge.js";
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
import { gateSpendApproval, resolveSpendApproval } from "./hitl.js";
import { runMaintenanceNoteCreate } from "./maintenance-note.js";

const OFFICE_ID = "00000000-0000-4000-8000-000000000001";
const CASE_ID = "00000000-0000-4000-8000-0000000000aa";

type AuditRow = {
  type: string;
  officeId: string;
  caseId?: string;
  actor: string;
  payload: Record<string, unknown>;
};
type ActivityRow = {
  type: string;
  officeId: string;
  caseId: string;
  statusLine?: string;
  payload: Record<string, unknown>;
};

function makeRecordingHitl(): {
  bridge: FoundationHitlBridge;
  audit: AuditRow[];
  activity: ActivityRow[];
  cases: Map<string, { takenOverBy: string | null }>;
} {
  const audit: AuditRow[] = [];
  const activity: ActivityRow[] = [];
  const cases = new Map<string, { takenOverBy: string | null }>([
    [CASE_ID, { takenOverBy: null }],
  ]);

  const bridge = createFoundationHitlBridge({
    store: {
      async takeover(_officeId, caseId, actor) {
        const row = cases.get(caseId);
        if (!row) throw new Error("case_not_found");
        row.takenOverBy = actor;
      },
      async release(_officeId, caseId) {
        const row = cases.get(caseId);
        if (!row) throw new Error("case_not_found");
        row.takenOverBy = null;
      },
    },
    audit: {
      async append(event) {
        audit.push({
          type: event.type,
          officeId: event.officeId,
          caseId: event.caseId,
          actor: event.actor,
          payload: event.payload,
        });
      },
    },
    activity: {
      async emit(event) {
        activity.push({
          type: event.type,
          officeId: event.officeId,
          caseId: event.caseId,
          statusLine: event.statusLine,
          payload: event.payload,
        });
      },
    },
  });

  return { bridge, audit, activity, cases };
}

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

  it("demo-honest default leaves over-cap spend pending", () => {
    const prev = process.env.PROPERTY_SPEND_AUTO_APPROVE;
    delete process.env.PROPERTY_SPEND_AUTO_APPROVE;
    try {
      const result = resolveSpendApproval({
        kind: "spend_cap",
        estimatedSpendAud: 900,
        spendCapAud: 500,
      });
      assert.equal(result.required, true);
      assert.equal(result.approved, false);
      assert.equal(result.reason, "pending_human_approval");
    } finally {
      if (prev === undefined) delete process.env.PROPERTY_SPEND_AUTO_APPROVE;
      else process.env.PROPERTY_SPEND_AUTO_APPROVE = prev;
    }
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

describe("property-office HITL spend → Foundation bridge", () => {
  it("gateSpendApproval opens Foundation takeover when pending", async () => {
    const { bridge, audit, activity, cases } = makeRecordingHitl();
    const approval = await gateSpendApproval(
      {
        kind: "spend_cap",
        estimatedSpendAud: 1200,
        spendCapAud: 500,
        officeId: OFFICE_ID,
        caseId: CASE_ID,
        summary: "over-cap trade",
      },
      { autoApprove: false, hitl: bridge },
    );

    assert.equal(approval.approved, false);
    assert.equal(approval.mode, "foundation");
    assert.equal(approval.foundationHitl, true);
    assert.equal(cases.get(CASE_ID)?.takenOverBy, "spend-hitl");
    assert.equal(audit.map((e) => e.type).join(","), "hitl.takeover");
    assert.equal(activity.map((e) => e.type).join(","), "agent.paused");
    assert.equal(activity[0]?.statusLine, "Paused — spend-cap approval");
    assert.equal(audit[0]?.payload.estimatedSpendAud, 1200);
  });

  it("releaseSpendHitl clears Foundation takeover and audits release", async () => {
    const { bridge, audit, activity, cases } = makeRecordingHitl();
    await gateSpendApproval(
      {
        kind: "spend_cap",
        estimatedSpendAud: 900,
        spendCapAud: 500,
        officeId: OFFICE_ID,
        caseId: CASE_ID,
      },
      { autoApprove: false, hitl: bridge },
    );

    const released = await releaseSpendHitl(bridge, {
      officeId: OFFICE_ID,
      caseId: CASE_ID,
      actor: "office-admin",
      payload: { decision: "approved" },
    });

    assert.equal(released.ok, true);
    assert.equal(cases.get(CASE_ID)?.takenOverBy, null);
    assert.deepEqual(
      audit.map((e) => e.type),
      ["hitl.takeover", "hitl.release"],
    );
    assert.deepEqual(
      activity.map((e) => e.type),
      ["agent.paused", "agent.listening"],
    );
    assert.equal(activity[1]?.statusLine, "Listening — spend-cap cleared");
    assert.equal(audit[1]?.payload.decision, "approved");
  });

  it("maintenance spend gate bridges pending approval to Foundation HITL", async () => {
    const pms = new MockPmsConnector();
    const seed = (await pms.listEnquiries())[0]!;
    const { bridge, audit, activity, cases } = makeRecordingHitl();

    const result = await runMaintenanceNoteCreate(
      pms,
      {
        enquiryId: seed.id,
        body: "Awaiting PM spend approval",
        estimatedSpendAud: 1200,
        spendCapAud: 500,
        autoApprove: false,
        officeId: OFFICE_ID,
        caseId: CASE_ID,
        dedupeKey: "wf-note-hitl",
      },
      { hitl: bridge },
    );

    assert.equal(result.status, "pending_approval");
    assert.equal(result.approval.mode, "foundation");
    assert.equal(result.approval.foundationHitl, true);
    assert.equal(cases.get(CASE_ID)?.takenOverBy, "spend-hitl");
    assert.ok(audit.some((e) => e.type === "hitl.takeover"));
    assert.ok(activity.some((e) => e.type === "agent.paused"));
    assert.equal(pms.listNotes().length, 0);

    await releaseSpendHitl(bridge, {
      officeId: OFFICE_ID,
      caseId: CASE_ID,
      actor: "ops",
    });
    assert.equal(cases.get(CASE_ID)?.takenOverBy, null);
    assert.ok(audit.some((e) => e.type === "hitl.release"));
    assert.ok(activity.some((e) => e.type === "agent.listening"));
  });

  it("arrears spend gate bridges pending approval to Foundation HITL", async () => {
    const pms = new MockPmsConnector();
    const { bridge, audit, activity, cases } = makeRecordingHitl();

    const result = await runArrearsSoftCollect(
      pms,
      {
        tenancyRef: "tenancy:mock-1",
        officeId: OFFICE_ID,
        caseId: CASE_ID,
        estimatedSpendAud: 900,
        spendCapAud: 500,
        autoApprove: false,
        dedupeKey: "arrears-hitl",
      },
      { hitl: bridge },
    );

    assert.equal(result.status, "pending_approval");
    assert.equal(result.approval?.mode, "foundation");
    assert.equal(result.approval?.foundationHitl, true);
    assert.equal(cases.get(CASE_ID)?.takenOverBy, "spend-hitl");
    assert.deepEqual(
      audit.map((e) => e.type),
      ["hitl.takeover"],
    );
    assert.equal(activity[0]?.type, "agent.paused");
    assert.equal(result.note, null);
    assert.equal(result.outbound, null);

    await releaseSpendHitl(bridge, {
      officeId: OFFICE_ID,
      caseId: CASE_ID,
      actor: "office-admin",
    });
    assert.equal(cases.get(CASE_ID)?.takenOverBy, null);
    assert.ok(audit.some((e) => e.type === "hitl.release"));
  });

  it("pending without bridge stays stub and does not pause a case", async () => {
    const approval = await gateSpendApproval(
      {
        kind: "spend_cap",
        estimatedSpendAud: 900,
        spendCapAud: 500,
        officeId: OFFICE_ID,
        caseId: CASE_ID,
      },
      { autoApprove: false },
    );
    assert.equal(approval.mode, "stub");
    assert.equal(approval.foundationHitl, undefined);
    assert.equal(approval.approved, false);
  });
});
