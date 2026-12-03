import { z } from "zod";
import type { FoundationHitlBridge } from "../foundation/hitl-bridge.js";
import {
  enqueueSoftCollectOutbound,
  type FoundationToolInvoker,
  type SoftCollectOutboundResult,
} from "../foundation/outbound.js";
import type { PmsConnector } from "../pms/connector.js";
import type { PmsBalance, PmsNote } from "../pms/types.js";
import {
  DEFAULT_SPEND_CAP_AUD,
  gateSpendApproval,
  type HitlApprovalResult,
} from "./hitl.js";

export const ArrearsSoftCollectInputSchema = z.object({
  tenancyRef: z.string().min(1),
  officeId: z.string().uuid(),
  /** Case id for Foundation `send_channel` when invoker is present. */
  caseId: z.string().uuid().optional(),
  /** Optional inbound / prior reply text to scan for hardship/dispute. */
  inboundText: z.string().optional(),
  /** Soft-collection reminder body (approved script template). */
  reminderBody: z
    .string()
    .min(1)
    .default(
      "Friendly reminder: your rent account appears overdue. Please contact the office if you need help.",
    ),
  /** Estimated sequence / channel spend for HITL spend-cap stub. */
  estimatedSpendAud: z.number().nonnegative().default(0),
  spendCapAud: z.number().positive().default(DEFAULT_SPEND_CAP_AUD),
  /**
   * HITL: when spend exceeds cap, auto-approve unless false
   * (leaves workflow pending without enqueue or PMS note).
   * With a Foundation HITL bridge + caseId, pending also opens
   * hitl.takeover for portal Live/audit.
   */
  autoApprove: z.boolean().optional(),
  approvedBy: z.string().optional(),
  channel: z.enum(["whatsapp", "sms", "email", "portal"]).optional(),
  dedupeKey: z.string().optional(),
});
export type ArrearsSoftCollectInput = z.infer<
  typeof ArrearsSoftCollectInputSchema
>;

export type ArrearsSoftCollectDeps = {
  /** Optional Foundation ToolBus invoker (`send_channel` et al.). */
  foundationTools?: FoundationToolInvoker;
  /** Optional Foundation HITL bridge (takeover/release → Live + audit). */
  hitl?: FoundationHitlBridge;
};

const HARDSHIP_HINT =
  /\b(hardship|cannot\s+pay|can'?t\s+pay|dispute|legal\s+aid|financial\s+difficulty|payment\s+plan|centrelink)\b/i;

/** Detect hardship / dispute language that must stop soft-collection. */
export function detectHardshipStop(text: string | undefined): boolean {
  if (!text) return false;
  return HARDSHIP_HINT.test(text);
}

export type ArrearsSoftCollectResult =
  | {
      workflow: "arrears_soft_collect";
      status: "skipped_no_arrears";
      balance: PmsBalance;
      approval: null;
      note: null;
      outbound: null;
      hardshipStop: boolean;
    }
  | {
      workflow: "arrears_soft_collect";
      status: "stopped_hardship";
      balance: PmsBalance;
      approval: null;
      note: PmsNote | null;
      outbound: SoftCollectOutboundResult | null;
      hardshipStop: true;
    }
  | {
      workflow: "arrears_soft_collect";
      status: "pending_approval";
      balance: PmsBalance;
      approval: HitlApprovalResult;
      note: null;
      outbound: null;
      hardshipStop: boolean;
    }
  | {
      workflow: "arrears_soft_collect";
      status: "reminder_enqueued" | "reminder_logged_only";
      balance: PmsBalance;
      approval: HitlApprovalResult;
      note: PmsNote;
      outbound: SoftCollectOutboundResult;
      hardshipStop: false;
    };

/**
 * Arrears soft-collection: mock PMS balance → hardship stop → HITL spend
 * gate (optional Foundation takeover) → optional Foundation `send_channel`
 * enqueue → PMS touch note.
 */
export async function runArrearsSoftCollect(
  pms: PmsConnector,
  raw: ArrearsSoftCollectInput,
  deps: ArrearsSoftCollectDeps = {},
): Promise<ArrearsSoftCollectResult> {
  const input = ArrearsSoftCollectInputSchema.parse(raw);

  const balance = await pms.readBalance(input.tenancyRef);
  if (!balance) {
    throw new Error(
      `arrears_soft_collect: unknown tenancy ${input.tenancyRef}`,
    );
  }
  if (balance.officeId !== input.officeId) {
    throw new Error(
      `arrears_soft_collect: office mismatch for ${input.tenancyRef}`,
    );
  }

  const hardshipFromText = detectHardshipStop(input.inboundText);
  if (balance.hardshipStop || hardshipFromText) {
    const stopped =
      balance.hardshipStop
        ? balance
        : await pms.setHardshipStop(input.tenancyRef, true);

    let note: PmsNote | null = null;
    const enquiryId = stopped.enquiryId;
    if (enquiryId) {
      note = await pms.createNote({
        enquiryId,
        body: `Arrears soft-collection stopped (hardship). ${
          input.inboundText?.slice(0, 200) ?? "flag already set"
        }`,
        kind: "arrears",
        dedupeKey: input.dedupeKey
          ? `${input.dedupeKey}:hardship`
          : undefined,
      });
    }

    let outbound: SoftCollectOutboundResult | null = null;
    if (input.caseId && deps.foundationTools) {
      outbound = await enqueueSoftCollectOutbound(deps.foundationTools, {
        officeId: input.officeId,
        caseId: input.caseId,
        body: "We have paused rent reminders and will have a team member contact you.",
        channel: input.channel ?? stopped.contactChannel ?? "sms",
        escalate: true,
        escalateReason: "arrears_hardship_stop",
        taskTitle: `Hardship stop — ${input.tenancyRef}`,
      });
    }

    return {
      workflow: "arrears_soft_collect",
      status: "stopped_hardship",
      balance: stopped,
      approval: null,
      note,
      outbound,
      hardshipStop: true,
    };
  }

  if (balance.amountDueAud <= 0 || balance.daysOverdue <= 0) {
    return {
      workflow: "arrears_soft_collect",
      status: "skipped_no_arrears",
      balance,
      approval: null,
      note: null,
      outbound: null,
      hardshipStop: false,
    };
  }

  const approval = await gateSpendApproval(
    {
      kind: "spend_cap",
      estimatedSpendAud: input.estimatedSpendAud,
      spendCapAud: input.spendCapAud,
      enquiryId: balance.enquiryId,
      summary: `arrears soft-collect ${input.tenancyRef} $${balance.amountDueAud}`,
      officeId: input.officeId,
      caseId: input.caseId,
    },
    {
      autoApprove: input.autoApprove,
      approvedBy: input.approvedBy,
      hitl: deps.hitl,
    },
  );

  if (approval.required && !approval.approved) {
    return {
      workflow: "arrears_soft_collect",
      status: "pending_approval",
      balance,
      approval,
      note: null,
      outbound: null,
      hardshipStop: false,
    };
  }

  const channel =
    input.channel ?? balance.contactChannel ?? ("sms" as const);

  let outbound: SoftCollectOutboundResult;
  if (!deps.foundationTools) {
    outbound = {
      enqueued: false,
      via: "unavailable",
      reason: "foundation_send_channel_unavailable",
    };
  } else if (!input.caseId) {
    outbound = {
      enqueued: false,
      via: "unavailable",
      reason: "case_id_required_for_send_channel",
    };
  } else {
    outbound = await enqueueSoftCollectOutbound(deps.foundationTools, {
      officeId: input.officeId,
      caseId: input.caseId,
      body: input.reminderBody,
      channel,
    });
  }

  const enquiryId = balance.enquiryId;
  if (!enquiryId) {
    throw new Error(
      `arrears_soft_collect: balance ${input.tenancyRef} has no enquiryId for touch log`,
    );
  }

  const note = await pms.createNote({
    enquiryId,
    body: `Arrears soft-collection touch (${channel}): ${input.reminderBody.slice(0, 160)} [via=${outbound.via}]`,
    kind: "arrears",
    estimatedSpendAud: input.estimatedSpendAud,
    dedupeKey: input.dedupeKey,
  });

  return {
    workflow: "arrears_soft_collect",
    status: outbound.enqueued ? "reminder_enqueued" : "reminder_logged_only",
    balance,
    approval,
    note,
    outbound,
    hardshipStop: false,
  };
}
