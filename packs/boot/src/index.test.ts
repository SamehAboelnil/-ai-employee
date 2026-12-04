import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  listPackHireViews,
  loadPacks,
  resetPackRegistry,
} from "@ai-employee/foundation-contracts";
import {
  createFoundationHitlBridge,
  loadPackToolHandlers,
  registerEnabledPacks,
  resetPackRuntimeState,
  resolvePackToolHandlers,
  routePackTool,
} from "./index.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";
const CASE_ID = "00000000-0000-4000-8000-0000000000aa";

describe("packs-boot", () => {
  beforeEach(() => {
    resetPackRegistry();
    resetPackRuntimeState();
  });

  it("registers enabled packs into the Foundation registry", () => {
    assert.deepEqual(loadPacks(), []);
    const registered = registerEnabledPacks();
    assert.equal(registered.length, 1);
    assert.equal(loadPacks().length, 1);
    const views = listPackHireViews();
    assert.equal(views.length, 1);
    assert.ok(views[0]?.name);
    assert.ok(views[0]?.defaultJobScope);
    // Hire view must not expose systemClients / secrets.
    assert.equal(
      "systemClients" in (views[0] as Record<string, unknown>),
      false,
    );
  });

  it("resolves pack tool handlers for a hired packId", async () => {
    registerEnabledPacks();
    const packId = loadPacks()[0]!.id;
    const handlers = resolvePackToolHandlers(packId, { officeId: OFFICE });
    assert.ok(handlers);
    for (const name of [
      "enquiry_intake",
      "maintenance_note_create",
      "arrears_soft_collect",
    ]) {
      assert.equal(typeof handlers![name], "function");
    }

    const intake = (await handlers!.enquiry_intake!({
      officeId: OFFICE,
      subject: "General question",
      body: "How do I update my details?",
      channel: "portal",
      customerRef: "boot-test",
    })) as { workflow: string; enquiry: { id: string } };

    assert.equal(intake.workflow, "enquiry_intake");
    assert.ok(intake.enquiry.id);

    const loaded = await loadPackToolHandlers({
      packId,
      officeId: OFFICE,
      foundationTools: {
        invoke: async () => ({ ok: true }),
      },
    });
    assert.ok(loaded?.enquiry_intake);
  });

  it("injects HITL bridge + send_channel into bound handlers", async () => {
    registerEnabledPacks();
    const packId = loadPacks()[0]!.id;

    const audit: { type: string }[] = [];
    const activity: { type: string }[] = [];
    const cases = new Map<string, { takenOverBy: string | null }>([
      [CASE_ID, { takenOverBy: null }],
    ]);
    const hitl = createFoundationHitlBridge({
      store: {
        async takeover(_officeId, caseId, actor) {
          cases.set(caseId, { takenOverBy: actor });
        },
        async release(_officeId, caseId) {
          cases.set(caseId, { takenOverBy: null });
        },
      },
      audit: {
        async append(event) {
          audit.push({ type: event.type });
        },
      },
      activity: {
        async emit(event) {
          activity.push({ type: event.type });
        },
      },
    });

    const channelCalls: string[] = [];
    const handlers = await loadPackToolHandlers({
      packId,
      officeId: OFFICE,
      foundationTools: {
        async invoke(name) {
          channelCalls.push(name);
          return { ok: true };
        },
      },
      hitl,
    });
    assert.ok(handlers);

    const pending = (await handlers!.maintenance_note_create!({
      enquiryId: "enq_mock_1",
      body: "Over-cap repair needs human approval",
      estimatedSpendAud: 900,
      spendCapAud: 500,
      autoApprove: false,
      officeId: OFFICE,
      caseId: CASE_ID,
    })) as {
      status: string;
      approval: { mode: string; foundationHitl?: boolean };
    };
    assert.equal(pending.status, "pending_approval");
    assert.equal(pending.approval.mode, "foundation");
    assert.equal(pending.approval.foundationHitl, true);
    assert.equal(cases.get(CASE_ID)?.takenOverBy, "spend-hitl");
    assert.ok(audit.some((e) => e.type === "hitl.takeover"));
    assert.ok(activity.some((e) => e.type === "agent.paused"));

    // Clear pause so send_channel path is unblocked in a real agent.
    cases.set(CASE_ID, { takenOverBy: null });

    const arrears = (await handlers!.arrears_soft_collect!({
      tenancyRef: "tenancy:mock-1",
      officeId: OFFICE,
      caseId: CASE_ID,
      reminderBody: "Soft reminder via injected channel",
      estimatedSpendAud: 1,
      dedupeKey: "boot-arrears-channel",
    })) as { status: string; outbound: { via: string } };
    assert.equal(arrears.status, "reminder_enqueued");
    assert.equal(arrears.outbound.via, "send_channel");
    assert.ok(channelCalls.includes("send_channel"));
  });

  it("builds HITL bridge from host hitlSinks", async () => {
    registerEnabledPacks();
    const packId = loadPacks()[0]!.id;
    const audit: string[] = [];
    const handlers = resolvePackToolHandlers(packId, {
      officeId: OFFICE,
      hitlSinks: {
        store: {
          async takeover() {
            /* pause */
          },
          async release() {
            /* resume */
          },
        },
        audit: {
          async append(event) {
            audit.push(event.type);
          },
        },
        activity: {
          async emit() {
            /* live */
          },
        },
      },
    });
    assert.ok(handlers);

    const pending = (await handlers!.maintenance_note_create!({
      enquiryId: "enq_mock_1",
      body: "Sinks path",
      estimatedSpendAud: 800,
      spendCapAud: 100,
      autoApprove: false,
      officeId: OFFICE,
      caseId: CASE_ID,
    })) as { approval: { foundationHitl?: boolean } };
    assert.equal(pending.approval.foundationHitl, true);
    assert.deepEqual(audit, ["hitl.takeover"]);
  });

  it("returns null for unknown packId", () => {
    registerEnabledPacks();
    assert.equal(
      resolvePackToolHandlers("no-such-pack", { officeId: OFFICE }),
      null,
    );
  });

  it("routes enquiry intake mid-turn for workflow keywords", () => {
    registerEnabledPacks();
    const packId = loadPacks()[0]!.id;
    const caseId = "22222222-2222-4222-8222-222222222222";
    const route = routePackTool({
      officeId: OFFICE,
      caseId,
      packId,
      query: "Please log this: leaking tap in unit 12 bathroom",
      channel: "portal",
      customerRef: "boot-customer",
      availableTools: ["enquiry_intake", "arrears_soft_collect"],
    });
    assert.ok(route);
    assert.equal(route!.tool, "enquiry_intake");
    assert.equal(route!.input.officeId, OFFICE);
    assert.equal(route!.input.body, "Please log this: leaking tap in unit 12 bathroom");
  });

  it("skips pack routing for handbook FAQ phrasing", () => {
    registerEnabledPacks();
    const packId = loadPacks()[0]!.id;
    const route = routePackTool({
      officeId: OFFICE,
      caseId: "22222222-2222-4222-8222-222222222222",
      packId,
      query: "What are your office hours?",
      availableTools: ["enquiry_intake", "arrears_soft_collect"],
    });
    assert.equal(route, null);
  });

  it("routes spend-cap demo phrases to maintenance_note_create over cap", () => {
    registerEnabledPacks();
    const packId = loadPacks()[0]!.id;
    const caseId = "22222222-2222-4222-8222-222222222222";
    const route = routePackTool({
      officeId: OFFICE,
      caseId,
      packId,
      query: "Emergency plumber quote $900 over spend cap",
      channel: "portal",
      availableTools: [
        "enquiry_intake",
        "maintenance_note_create",
        "arrears_soft_collect",
      ],
    });
    assert.ok(route);
    assert.equal(route!.tool, "maintenance_note_create");
    assert.equal(route!.reason, "spend_cap_demo");
    assert.equal(route!.input.estimatedSpendAud, 900);
    assert.equal(route!.input.spendCapAud, 500);
  });
});
