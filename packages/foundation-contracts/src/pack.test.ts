import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EMPTY_PACKS,
  PackRegistrationSchema,
  loadPacks,
} from "./pack.js";

describe("PackRegistration M0 no-op", () => {
  it("loadPacks returns zero packs", () => {
    const packs = loadPacks();
    assert.deepEqual(packs, []);
    assert.equal(packs.length, EMPTY_PACKS.length);
  });

  it("schema forces enabled:false (no vertical packs in foundation)", () => {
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
    assert.equal(enabledTrue.success, false);
  });
});
