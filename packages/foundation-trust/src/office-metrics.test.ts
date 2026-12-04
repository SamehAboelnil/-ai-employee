import { describe, expect, it } from "vitest";
import {
  aggregateOfficeMetrics,
  caseHitlTiming,
} from "./office-metrics.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";
const CASE_A = "22222222-2222-4222-8222-222222222222";
const CASE_B = "33333333-3333-4333-8333-333333333333";

describe("aggregateOfficeMetrics", () => {
  it("computes cite/refuse/escalate/HITL rates and timings", () => {
    const events = [
      {
        type: "answer.grounded",
        caseId: CASE_A,
        createdAt: "2026-12-04T00:00:00.000Z",
      },
      {
        type: "answer.refused",
        caseId: CASE_A,
        createdAt: "2026-12-04T00:01:00.000Z",
        payload: { reason: "empty_retrieve" },
      },
      {
        type: "answer.escalated",
        caseId: CASE_B,
        createdAt: "2026-12-04T00:02:00.000Z",
        payload: { reason: "customer_requested", escalated: true },
      },
      {
        type: "hitl.takeover",
        caseId: CASE_B,
        actor: "escalate-hitl",
        createdAt: "2026-12-04T00:02:05.000Z",
        payload: { reason: "customer_requested" },
      },
      {
        type: "hitl.release",
        caseId: CASE_B,
        actor: "office-admin",
        createdAt: "2026-12-04T00:03:05.000Z",
        payload: { previousActor: "escalate-hitl" },
      },
    ];

    const snap = aggregateOfficeMetrics({
      officeId: OFFICE,
      events,
      now: "2026-12-04T00:10:00.000Z",
    });

    expect(snap.totals.grounded).toBe(1);
    expect(snap.totals.refused).toBe(1);
    expect(snap.totals.escalated).toBe(1);
    expect(snap.totals.answerTurns).toBe(3);
    expect(snap.rates.citeRate).toBeCloseTo(1 / 3);
    expect(snap.rates.refuseRate).toBeCloseTo(1 / 3);
    expect(snap.rates.softEscalateRate).toBeCloseTo(1 / 3);
    expect(snap.rates.hitlRate).toBeCloseTo(0.5);
    expect(snap.rates.spendCapPauseRate).toBe(0);
    expect(snap.rates.hardshipStopRate).toBe(0);
    expect(snap.rates.escalateToPolicyRate).toBe(0);
    expect(snap.hitlTiming.timeToHitlMsP50).toBe(5000);
    expect(snap.hitlTiming.timeInHitlMsP50).toBe(60_000);
    expect(snap.openEscalations).toBe(0);
    expect(snap.releaseResolutions.unspecified).toBe(1);
  });

  it("rolls up spend-cap / hardship / escalate→policy Should rates", () => {
    const events = [
      {
        type: "answer.escalated",
        caseId: CASE_A,
        createdAt: "2026-12-04T00:00:00.000Z",
        payload: { reason: "empty_retrieve" },
      },
      {
        type: "hitl.takeover",
        caseId: CASE_A,
        createdAt: "2026-12-04T00:00:01.000Z",
        payload: { reason: "spend_cap" },
      },
      {
        type: "hitl.release",
        caseId: CASE_A,
        createdAt: "2026-12-04T00:01:00.000Z",
        payload: { previousActor: "spend-hitl", resolution: "approved_spend" },
      },
      {
        type: "kb.draft.synced",
        caseId: CASE_A,
        createdAt: "2026-12-04T00:02:00.000Z",
        payload: {},
      },
      {
        type: "hitl.takeover",
        caseId: CASE_B,
        createdAt: "2026-12-04T00:03:00.000Z",
        payload: { reason: "hardship_stop" },
      },
    ];
    const snap = aggregateOfficeMetrics({
      officeId: OFFICE,
      events,
      now: "2026-12-04T00:10:00.000Z",
    });
    expect(snap.totals.hitlTakeovers).toBe(2);
    expect(snap.rates.spendCapPauseRate).toBeCloseTo(0.5);
    expect(snap.rates.hardshipStopRate).toBeCloseTo(0.5);
    expect(snap.rates.escalateToPolicyRate).toBeCloseTo(0.5);
    expect(snap.releaseResolutions.approved_spend).toBe(1);
  });

  it("counts open HITL pauses", () => {
    const snap = aggregateOfficeMetrics({
      officeId: OFFICE,
      events: [
        {
          type: "answer.escalated",
          caseId: CASE_A,
          createdAt: "2026-12-04T00:00:00.000Z",
          payload: { reason: "empty_retrieve" },
        },
        {
          type: "hitl.takeover",
          caseId: CASE_A,
          createdAt: "2026-12-04T00:00:01.000Z",
          payload: { reason: "empty_retrieve" },
        },
      ],
      cases: [{ id: CASE_A, takenOverBy: "escalate-hitl" }],
      now: "2026-12-04T00:20:00.000Z",
    });
    expect(snap.openEscalations).toBe(1);
  });
});

describe("caseHitlTiming", () => {
  it("derives time-to / time-in HITL from audit", () => {
    const timing = caseHitlTiming([
      {
        type: "answer.escalated",
        createdAt: "2026-12-04T00:00:00.000Z",
        payload: { reason: "customer_requested" },
      },
      {
        type: "hitl.takeover",
        createdAt: "2026-12-04T00:00:10.000Z",
        actor: "escalate-hitl",
        payload: { reason: "customer_requested" },
      },
      {
        type: "hitl.release",
        createdAt: "2026-12-04T00:01:10.000Z",
        payload: {},
      },
    ]);
    expect(timing.timeToHitlMs).toBe(10_000);
    expect(timing.timeInHitlMs).toBe(60_000);
    expect(timing.takeoverReason).toBe("customer_requested");
  });
});
