import { z } from "zod";
import type { PmsConnector } from "../pms/connector.js";
import type { PmsNote } from "../pms/types.js";
import {
  DEFAULT_SPEND_CAP_AUD,
  resolveSpendApproval,
  type HitlApprovalResult,
} from "./hitl.js";

export const MaintenanceNoteInputSchema = z.object({
  enquiryId: z.string().min(1),
  body: z.string().min(1),
  estimatedSpendAud: z.number().nonnegative().default(0),
  spendCapAud: z.number().positive().default(DEFAULT_SPEND_CAP_AUD),
  /**
   * HITL stub: when spend exceeds cap, auto-approve unless false
   * (leaves workflow pending without writing the PMS note).
   */
  autoApprove: z.boolean().optional(),
  approvedBy: z.string().optional(),
  dedupeKey: z.string().optional(),
});
export type MaintenanceNoteInput = z.infer<typeof MaintenanceNoteInputSchema>;

export type MaintenanceNoteResult =
  | {
      workflow: "maintenance_note_create";
      status: "created";
      note: PmsNote;
      approval: HitlApprovalResult;
    }
  | {
      workflow: "maintenance_note_create";
      status: "pending_approval";
      note: null;
      approval: HitlApprovalResult;
    };

/**
 * Maintenance note create workflow: spend-cap HITL stub → PMS note.
 * Mock PMS only until PropertyMe / Console Cloud is chosen.
 */
export async function runMaintenanceNoteCreate(
  pms: PmsConnector,
  raw: MaintenanceNoteInput,
): Promise<MaintenanceNoteResult> {
  const input = MaintenanceNoteInputSchema.parse(raw);

  const enquiry = await pms.readEnquiry(input.enquiryId);
  if (!enquiry) {
    throw new Error(
      `maintenance_note_create: unknown enquiry ${input.enquiryId}`,
    );
  }

  const approval = resolveSpendApproval(
    {
      kind: "spend_cap",
      estimatedSpendAud: input.estimatedSpendAud,
      spendCapAud: input.spendCapAud,
      enquiryId: input.enquiryId,
      summary: input.body.slice(0, 120),
    },
    {
      autoApprove: input.autoApprove,
      approvedBy: input.approvedBy,
    },
  );

  if (approval.required && !approval.approved) {
    return {
      workflow: "maintenance_note_create",
      status: "pending_approval",
      note: null,
      approval,
    };
  }

  const note = await pms.createNote({
    enquiryId: input.enquiryId,
    body: input.body,
    kind: "maintenance",
    estimatedSpendAud: input.estimatedSpendAud,
    dedupeKey: input.dedupeKey,
  });

  return {
    workflow: "maintenance_note_create",
    status: "created",
    note,
    approval,
  };
}
