import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CreateOfficeWorkflowSchema,
  foundationWorkflowTemplates,
  OfficeWorkflowSchema,
  WorkflowTriggerSchema,
} from "./workflow.js";

describe("office workflows contracts", () => {
  it("parses foundation templates", () => {
    const templates = foundationWorkflowTemplates();
    assert.ok(templates.length >= 3);
    for (const t of templates) {
      assert.ok(t.key.startsWith("foundation."));
      WorkflowTriggerSchema.parse(t.trigger);
      assert.ok(t.steps.length >= 1);
    }
  });

  it("validates create + office workflow shapes", () => {
    const created = CreateOfficeWorkflowSchema.parse({
      name: "Demo",
      trigger: { kind: "empty_retrieve" },
      steps: [{ id: "e", type: "escalate", reason: "empty_retrieve" }],
    });
    assert.equal(created.trigger.kind, "empty_retrieve");

    const now = new Date().toISOString();
    OfficeWorkflowSchema.parse({
      id: "11111111-1111-4111-8111-111111111111",
      officeId: "11111111-1111-4111-8111-111111111111",
      name: "Demo",
      enabled: true,
      trigger: created.trigger,
      steps: created.steps,
      createdAt: now,
      updatedAt: now,
    });
  });
});
