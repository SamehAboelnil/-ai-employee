import { foundationWorkflowTemplates } from "@ai-employee/foundation-contracts";
import type { WorkflowTemplate } from "@ai-employee/foundation-contracts";
import { listPropertyOfficeWorkflowTemplates } from "@ai-employee/pack-property-office";

/**
 * Merge Foundation + pack workflow templates for Admin catalog.
 * Apps import packs-boot only (check:forbidden).
 */
export function listWorkflowTemplates(): WorkflowTemplate[] {
  return [
    ...foundationWorkflowTemplates(),
    ...listPropertyOfficeWorkflowTemplates(),
  ];
}
