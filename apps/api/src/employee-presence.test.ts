import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deriveEmployeePresence } from "./employee-presence.js";

const NOW = Date.parse("2026-12-05T09:00:00.000Z");

describe("deriveEmployeePresence", () => {
  it("returns idle mock when no case / activity", () => {
    const r = deriveEmployeePresence({
      role: "customer",
      employeeStatus: "on_duty",
      activeCaseId: null,
      events: [],
      nowMs: NOW,
    });
    assert.equal(r.presence, "idle");
    assert.equal(r.source, "mock_idle");
    assert.match(r.statusLine, /waiting/i);
  });

  it("maps retrieving to working with soft customer label", () => {
    const r = deriveEmployeePresence({
      role: "customer",
      employeeStatus: "on_duty",
      activeCaseId: "11111111-1111-4111-8111-111111111101",
      events: [
        {
          type: "agent.retrieving",
          statusLine: "Retrieving handbook",
          createdAt: new Date(NOW - 1_000).toISOString(),
        },
      ],
      nowMs: NOW,
    });
    assert.equal(r.presence, "working");
    assert.match(r.statusLine, /handbook/i);
    assert.match(r.window[0]!.label, /handbook/i);
    assert.doesNotMatch(r.window[0]!.label, /^Retrieving handbook$/);
  });

  it("keeps ops statusLine for Boss", () => {
    const r = deriveEmployeePresence({
      role: "office_admin",
      employeeStatus: "on_duty",
      activeCaseId: "11111111-1111-4111-8111-111111111101",
      events: [
        {
          type: "agent.retrieving",
          statusLine: "Retrieving handbook",
          payload: { hits: 2 },
          createdAt: new Date(NOW - 500).toISOString(),
        },
      ],
      nowMs: NOW,
    });
    assert.equal(r.presence, "working");
    assert.ok(r.window[0]!.label.includes("hits=2"));
  });

  it("marks paused on takeover with Office Admin label", () => {
    const r = deriveEmployeePresence({
      role: "office_admin",
      employeeStatus: "paused",
      takenOverBy: "office-admin",
      activeCaseId: "11111111-1111-4111-8111-111111111101",
      events: [
        {
          type: "agent.paused",
          statusLine: "Paused — human takeover",
          createdAt: new Date(NOW).toISOString(),
        },
      ],
      nowMs: NOW,
    });
    assert.equal(r.presence, "paused");
    assert.match(r.statusLine, /HITL · Office Admin/);
  });

  it("does not pause a case solely because hire status is paused", () => {
    const r = deriveEmployeePresence({
      role: "office_admin",
      employeeStatus: "paused",
      takenOverBy: null,
      activeCaseId: "11111111-1111-4111-8111-111111111101",
      events: [
        {
          type: "agent.grounded",
          statusLine: "Grounded",
          createdAt: new Date(NOW - 2_000).toISOString(),
        },
      ],
      nowMs: NOW,
    });
    assert.equal(r.presence, "idle");
    assert.equal(r.statusLine, "Grounded");
  });

  it("forces working when chatInFlight", () => {
    const r = deriveEmployeePresence({
      role: "customer",
      employeeStatus: "on_duty",
      activeCaseId: null,
      events: [],
      chatInFlight: true,
      nowMs: NOW,
    });
    assert.equal(r.presence, "working");
  });

  it("settles idle after grounded outcome", () => {
    const r = deriveEmployeePresence({
      role: "office_admin",
      employeeStatus: "on_duty",
      activeCaseId: "11111111-1111-4111-8111-111111111101",
      events: [
        {
          type: "agent.grounded",
          statusLine: "Grounded",
          createdAt: new Date(NOW - 2_000).toISOString(),
        },
      ],
      nowMs: NOW,
    });
    assert.equal(r.presence, "idle");
    assert.equal(r.statusLine, "Grounded");
  });
});
