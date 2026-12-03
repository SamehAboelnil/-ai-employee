import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
  EMPTY_PACKS,
  PackRegistrationSchema,
  loadPacks,
  registerPack,
  resetPackRegistry,
} from "./pack.js";

describe("PackRegistration seam", () => {
  beforeEach(() => {
    resetPackRegistry();
  });

  it("loadPacks returns zero packs until something registers", () => {
    const packs = loadPacks();
    assert.deepEqual(packs, []);
    assert.equal(packs.length, EMPTY_PACKS.length);
  });

  it("schema allows enabled packs (verticals live outside foundation)", () => {
    const ok = PackRegistrationSchema.safeParse({
      id: "demo",
      name: "Demo",
      enabled: false,
    });
    assert.equal(ok.success, true);

    const enabledTrue = PackRegistrationSchema.safeParse({
      id: "vertical-pack",
      name: "Example Vertical",
      enabled: true,
    });
    assert.equal(enabledTrue.success, true);
  });

  it("registerPack makes packs visible to loadPacks", () => {
    registerPack({
      id: "example",
      name: "Example",
      enabled: true,
    });
    const packs = loadPacks();
    assert.equal(packs.length, 1);
    assert.equal(packs[0]?.id, "example");
    assert.equal(packs[0]?.enabled, true);
  });
});
