import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  listPackHireViews,
  loadPacks,
  resetPackRegistry,
} from "@ai-employee/foundation-contracts";
import {
  loadPackToolHandlers,
  registerEnabledPacks,
  resetPackRuntimeState,
  resolvePackToolHandlers,
} from "./index.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";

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

  it("returns null for unknown packId", () => {
    registerEnabledPacks();
    assert.equal(
      resolvePackToolHandlers("no-such-pack", { officeId: OFFICE }),
      null,
    );
  });
});
