import { describe, expect, it } from "vitest";
import {
  aggregateOfficeHealth,
  auditHasTraffic,
  findLastGoodTurn,
  healthToneToPortal,
  type OfficeHealthInput,
} from "./office-health.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-12-04T00:00:00.000Z";

function baseInput(
  overrides: Partial<OfficeHealthInput> = {},
): OfficeHealthInput {
  return {
    officeId: OFFICE,
    now: NOW,
    runtime: {
      apiOk: true,
      persistence: "memory",
      outboxMode: "memory",
      workerOk: null,
    },
    channels: {
      portal: "connected",
      sms: "sandbox",
      email: "mailpit",
      whatsapp: "sandbox",
    },
    employeeStatus: "on_duty",
    knowledge: {
      sources: [
        {
          id: "demo-handbook",
          status: "healthy",
          syncedAt: "2026-12-03T20:00:00.000Z",
        },
      ],
    },
    agent: {
      lastGoodTurnAt: "2026-12-03T22:00:00.000Z",
      lastGoodTurnType: "answer.grounded",
      hasTraffic: true,
    },
    ...overrides,
  };
}

describe("aggregateOfficeHealth", () => {
  it("returns green when all four checks are healthy", () => {
    const snap = aggregateOfficeHealth(baseInput());
    expect(snap.overall).toBe("green");
    expect(snap.summary).toBe("Healthy");
    expect(snap.checks).toHaveLength(4);
    expect(snap.checks.every((c) => c.tone === "green")).toBe(true);
    expect(healthToneToPortal(snap.overall)).toBe("ok");
  });

  it("marks channels orange when SMS/email/WA are still stub", () => {
    const snap = aggregateOfficeHealth(
      baseInput({
        channels: {
          portal: "connected",
          sms: "stub",
          email: "stub",
          whatsapp: "stub",
        },
      }),
    );
    expect(snap.overall).toBe("orange");
    expect(snap.summary).toBe("Degraded: channels");
    expect(snap.checks.find((c) => c.id === "channels")?.tone).toBe("orange");
  });

  it("marks channels red when portal is disconnected", () => {
    const snap = aggregateOfficeHealth(
      baseInput({
        channels: {
          portal: "disconnected",
          sms: "connected",
          email: "connected",
          whatsapp: "connected",
        },
      }),
    );
    expect(snap.overall).toBe("red");
    expect(snap.summary).toBe("Unhealthy: channels");
  });

  it("marks knowledge orange when sync is stale beyond 24h", () => {
    const snap = aggregateOfficeHealth(
      baseInput({
        knowledge: {
          sources: [
            {
              id: "demo-handbook",
              status: "healthy",
              syncedAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        },
      }),
    );
    expect(snap.checks.find((c) => c.id === "knowledge")?.tone).toBe("orange");
    expect(snap.overall).toBe("orange");
    expect(snap.summary).toBe("Degraded: KB stale");
  });

  it("marks knowledge red when every source failed", () => {
    const snap = aggregateOfficeHealth(
      baseInput({
        knowledge: {
          sources: [
            {
              id: "c1",
              status: "failed",
              syncedAt: "2026-12-03T20:00:00.000Z",
            },
          ],
        },
      }),
    );
    expect(snap.overall).toBe("red");
    expect(snap.summary).toBe("Unhealthy: KB");
  });

  it("marks agent orange when awaiting first good turn (no traffic)", () => {
    const snap = aggregateOfficeHealth(
      baseInput({
        agent: {
          lastGoodTurnAt: null,
          hasTraffic: false,
        },
      }),
    );
    expect(snap.checks.find((c) => c.id === "agent")?.tone).toBe("orange");
    expect(snap.summary).toBe("Degraded: awaiting first turn");
  });

  it("marks agent red when traffic exists but no good turn", () => {
    const snap = aggregateOfficeHealth(
      baseInput({
        agent: {
          lastGoodTurnAt: null,
          hasTraffic: true,
        },
      }),
    );
    expect(snap.checks.find((c) => c.id === "agent")?.tone).toBe("red");
    expect(snap.summary).toBe("Unhealthy: agent silence");
  });

  it("marks agent orange while HITL paused even if last turn is fresh", () => {
    const snap = aggregateOfficeHealth(
      baseInput({ employeeStatus: "paused" }),
    );
    expect(snap.checks.find((c) => c.id === "agent")?.tone).toBe("orange");
    expect(snap.summary).toBe("Degraded: HITL paused");
    expect(snap.checks.find((c) => c.id === "runtime")?.tone).toBe("green");
  });

  it("requires worker when outboxMode=postgres", () => {
    const unreachable = aggregateOfficeHealth(
      baseInput({
        runtime: {
          apiOk: true,
          persistence: "postgres",
          outboxMode: "postgres",
          workerOk: null,
        },
      }),
    );
    expect(unreachable.checks.find((c) => c.id === "runtime")?.tone).toBe(
      "orange",
    );

    const down = aggregateOfficeHealth(
      baseInput({
        runtime: {
          apiOk: true,
          persistence: "postgres",
          outboxMode: "postgres",
          workerOk: false,
        },
      }),
    );
    expect(down.checks.find((c) => c.id === "runtime")?.tone).toBe("red");
    expect(down.overall).toBe("red");
  });

  it("marks agent red after silence beyond stale window", () => {
    const snap = aggregateOfficeHealth(
      baseInput({
        agent: {
          lastGoodTurnAt: "2026-11-30T00:00:00.000Z",
          lastGoodTurnType: "answer.refused",
          hasTraffic: true,
        },
      }),
    );
    expect(snap.checks.find((c) => c.id === "agent")?.tone).toBe("red");
  });
});

describe("findLastGoodTurn / auditHasTraffic", () => {
  it("picks latest grounded or refused (including outbound outcome)", () => {
    const found = findLastGoodTurn([
      {
        type: "answer.grounded",
        createdAt: "2026-12-03T10:00:00.000Z",
      },
      {
        type: "message.outbound",
        createdAt: "2026-12-03T12:00:00.000Z",
        payload: { outcome: "refused" },
      },
      {
        type: "retrieve.executed",
        createdAt: "2026-12-03T13:00:00.000Z",
      },
    ]);
    expect(found).toEqual({
      at: "2026-12-03T12:00:00.000Z",
      type: "message.outbound:refused",
    });
    expect(auditHasTraffic([{ type: "retrieve.executed" }])).toBe(true);
    expect(auditHasTraffic([{ type: "kb.sync.completed" }])).toBe(false);
  });
});
