import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  listPackHireViews,
  loadPacks,
  resetPackRegistry,
} from "@ai-employee/foundation-contracts";
import { registerEnabledPacks } from "./index.js";

describe("packs-boot", () => {
  beforeEach(() => {
    resetPackRegistry();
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
});
