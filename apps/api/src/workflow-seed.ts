import { randomUUID } from "node:crypto";
import {
  foundationWorkflowTemplates,
  type CreateOfficeWorkflow,
  type OfficeWorkflow,
  type WorkflowTemplate,
} from "@ai-employee/foundation-contracts";

/** Build a create payload from a catalog template. */
export function workflowFromTemplate(
  template: WorkflowTemplate,
  opts?: { enabled?: boolean },
): CreateOfficeWorkflow {
  return {
    name: template.name,
    description: template.description,
    enabled: opts?.enabled ?? template.enabledByDefault ?? false,
    trigger: template.trigger,
    steps: template.steps,
    guardrails: template.guardrails,
    bindToPackId: template.bindToPackId ?? null,
    templateKey: template.key,
  };
}

/** Demo seed: Foundation templates only (check:forbidden). Pack templates via catalog. */
export function demoWorkflowCreates(): CreateOfficeWorkflow[] {
  return foundationWorkflowTemplates().map((t) =>
    workflowFromTemplate(t, { enabled: t.enabledByDefault ?? false }),
  );
}

export function materializeWorkflow(
  officeId: string,
  input: CreateOfficeWorkflow,
  id?: string,
): OfficeWorkflow {
  const now = new Date().toISOString();
  return {
    id: id ?? randomUUID(),
    officeId,
    name: input.name,
    description: input.description,
    enabled: input.enabled ?? false,
    trigger: input.trigger,
    steps: input.steps,
    guardrails: input.guardrails,
    bindToPackId: input.bindToPackId ?? null,
    templateKey: input.templateKey,
    createdAt: now,
    updatedAt: now,
  };
}
