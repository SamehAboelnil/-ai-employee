import { describe, expect, it } from "vitest";
import type { OfficeWorkflow } from "@ai-employee/foundation-contracts";
import {
  selectMatchingWorkflow,
  workflowMatchesTrigger,
} from "./workflow-runtime.js";

function wf(
  partial: Partial<OfficeWorkflow> &
    Pick<OfficeWorkflow, "id" | "name" | "trigger" | "steps">,
): OfficeWorkflow {
  const now = new Date().toISOString();
  return {
    officeId: "11111111-1111-4111-8111-111111111111",
    enabled: true,
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

describe("workflow matching", () => {
  it("matches intent keywords case-insensitively", () => {
    const workflow = wf({
      id: "11111111-1111-4111-8111-111111111101",
      name: "Demo ping",
      trigger: {
        kind: "intent_keyword",
        keywords: ["workflow-demo-ping"],
      },
      steps: [{ id: "m", type: "message_template", body: "ok" }],
    });
    expect(
      workflowMatchesTrigger(
        workflow,
        {
          officeId: workflow.officeId,
          caseId: "11111111-1111-4111-8111-111111111102",
          channel: "portal",
          query: "Please run WORKFLOW-DEMO-PING now",
          packId: null,
        },
        "pre_retrieve",
      ),
    ).toBe(true);
  });

  it("matches empty_retrieve only in empty phase", () => {
    const workflow = wf({
      id: "11111111-1111-4111-8111-111111111103",
      name: "Empty escalate",
      trigger: { kind: "empty_retrieve" },
      steps: [{ id: "e", type: "escalate", reason: "empty_retrieve" }],
    });
    const ctx = {
      officeId: workflow.officeId,
      caseId: "11111111-1111-4111-8111-111111111104",
      channel: "portal",
      query: "unknown",
      packId: null,
    };
    expect(workflowMatchesTrigger(workflow, ctx, "pre_retrieve")).toBe(false);
    expect(workflowMatchesTrigger(workflow, ctx, "empty_retrieve")).toBe(true);
  });

  it("respects after_hours window with injected now", () => {
    const workflow = wf({
      id: "11111111-1111-4111-8111-111111111105",
      name: "After hours",
      trigger: {
        kind: "after_hours",
        timezone: "UTC",
        startHour: 9,
        endHour: 17,
      },
      steps: [{ id: "e", type: "escalate", reason: "other" }],
    });
    const base = {
      officeId: workflow.officeId,
      caseId: "11111111-1111-4111-8111-111111111106",
      channel: "portal",
      query: "hello",
      packId: null as string | null,
    };
    expect(
      workflowMatchesTrigger(
        workflow,
        { ...base, now: new Date("2026-12-05T02:00:00.000Z") },
        "pre_retrieve",
      ),
    ).toBe(true);
    expect(
      workflowMatchesTrigger(
        workflow,
        { ...base, now: new Date("2026-12-05T10:00:00.000Z") },
        "pre_retrieve",
      ),
    ).toBe(false);
  });

  it("skips pack-bound workflows when hire pack differs", () => {
    const workflow = wf({
      id: "11111111-1111-4111-8111-111111111107",
      name: "Pack bound",
      bindToPackId: "vertical-demo",
      trigger: {
        kind: "intent_keyword",
        keywords: ["urgent-repair"],
      },
      steps: [{ id: "m", type: "message_template", body: "ok" }],
    });
    expect(
      selectMatchingWorkflow(
        [workflow],
        {
          officeId: workflow.officeId,
          caseId: "11111111-1111-4111-8111-111111111108",
          channel: "portal",
          query: "urgent-repair please",
          packId: null,
        },
        "pre_retrieve",
      ),
    ).toBeNull();
  });
});
