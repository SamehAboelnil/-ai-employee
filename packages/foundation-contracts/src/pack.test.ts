import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
  EMPTY_PACKS,
  PackRegistrationSchema,
  listPackHireViews,
  loadPacks,
  registerPack,
  resetPackRegistry,
  toPackHireView,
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
      description: "Example hire blurb",
      defaultJobScope: "Answer from the handbook.",
    });
    assert.equal(enabledTrue.success, true);
  });

  it("registerPack makes packs visible to loadPacks", () => {
    registerPack({
      id: "example",
      name: "Example",
      enabled: true,
      description: "Example pack",
      defaultJobScope: "Do the work.",
      systemClients: { sor: { kind: "mock", token: "secret-never-hire" } },
    });
    const packs = loadPacks();
    assert.equal(packs.length, 1);
    assert.equal(packs[0]?.id, "example");
    assert.equal(packs[0]?.enabled, true);

    const view = toPackHireView(packs[0]!);
    assert.equal(view.description, "Example pack");
    assert.equal(view.defaultJobScope, "Do the work.");
    assert.equal(
      "systemClients" in (view as Record<string, unknown>),
      false,
    );
    assert.equal(listPackHireViews().length, 1);
  });

  it("listPackHireViews skips disabled packs", () => {
    registerPack({ id: "off", name: "Off", enabled: false });
    registerPack({ id: "on", name: "On", enabled: true });
    const views = listPackHireViews();
    assert.equal(views.length, 1);
    assert.equal(views[0]?.id, "on");
  });
});
