import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  activeCaseView,
  customerPersonaLabel,
  hitlHumanLabel,
  pickPreferredLiveCase,
  sortCasesForLive,
} from "./live-case-clarity.js";

describe("hitlHumanLabel", () => {
  it("maps office-admin to Office Admin", () => {
    assert.equal(hitlHumanLabel("office-admin"), "Office Admin");
  });

  it("maps ops and escalate-hitl to Boss", () => {
    assert.equal(hitlHumanLabel("ops"), "Boss");
    assert.equal(hitlHumanLabel("escalate-hitl"), "Boss");
  });

  it("maps spend-hitl to Office Admin", () => {
    assert.equal(hitlHumanLabel("spend-hitl"), "Office Admin");
  });

  it("returns null when unset", () => {
    assert.equal(hitlHumanLabel(null), null);
    assert.equal(hitlHumanLabel(undefined), null);
  });
});

describe("customerPersonaLabel", () => {
  it("maps demo and chat refs", () => {
    assert.equal(customerPersonaLabel("maya-demo"), "Maya");
    assert.equal(customerPersonaLabel("maya"), "Maya");
    assert.equal(customerPersonaLabel("sam-demo"), "Sam");
    assert.equal(customerPersonaLabel("riley@example.com"), "Riley");
  });
});

describe("pickPreferredLiveCase", () => {
  it("prefers paused over open, then highest messageCount", () => {
    const pick = pickPreferredLiveCase([
      {
        id: "maya",
        channel: "portal",
        customerRef: "maya-demo",
        messageCount: 4,
        takenOverBy: null,
      },
      {
        id: "sam",
        channel: "portal",
        customerRef: "sam-demo",
        messageCount: 2,
        takenOverBy: "escalate-hitl",
      },
      {
        id: "jordan",
        channel: "portal",
        customerRef: "jordan-demo",
        messageCount: 3,
        takenOverBy: null,
      },
    ]);
    assert.equal(pick?.id, "sam");
  });

  it("falls back to most recent open when none paused", () => {
    const pick = pickPreferredLiveCase([
      {
        id: "maya",
        channel: "portal",
        customerRef: "maya-demo",
        messageCount: 2,
        takenOverBy: null,
      },
      {
        id: "jordan",
        channel: "portal",
        customerRef: "jordan-demo",
        messageCount: 5,
        takenOverBy: null,
      },
    ]);
    assert.equal(pick?.id, "jordan");
  });
});

describe("sortCasesForLive", () => {
  it("orders paused first then by messageCount", () => {
    const sorted = sortCasesForLive([
      {
        id: "maya",
        channel: "portal",
        customerRef: "maya-demo",
        messageCount: 9,
        takenOverBy: null,
      },
      {
        id: "sam",
        channel: "portal",
        customerRef: "sam-demo",
        messageCount: 1,
        takenOverBy: "escalate-hitl",
      },
    ]);
    assert.equal(sorted[0]?.id, "sam");
    assert.equal(sorted[1]?.id, "maya");
  });
});

describe("activeCaseView", () => {
  it("builds title + human label", () => {
    const view = activeCaseView({
      id: "11111111-1111-4111-8111-111111111101",
      channel: "portal",
      customerRef: "sam-demo",
      takenOverBy: "escalate-hitl",
    });
    assert.equal(view.persona, "Sam");
    assert.equal(view.title, "Sam · portal");
    assert.equal(view.takenOverByLabel, "Boss");
  });
});
