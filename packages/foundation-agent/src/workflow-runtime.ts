import type {
  EscalationReason,
  OfficeWorkflow,
  TurnResult,
  WorkflowStep,
  WorkflowTrigger,
} from "@ai-employee/foundation-contracts";
import { normalizeEscalationReason } from "@ai-employee/foundation-contracts";
import type { ActivityWriter, AuditWriter } from "@ai-employee/foundation-audit";
import type { ToolBus } from "./toolbus.js";
import type { BudgetTracker } from "./budgets.js";

export type WorkflowMatchPhase = "pre_retrieve" | "empty_retrieve";

export type WorkflowMatchContext = {
  officeId: string;
  caseId: string;
  channel: string;
  query: string;
  packId: string | null;
  /** Wall clock for after_hours (injectable in tests). */
  now?: Date;
};

export type WorkflowRunResult = {
  matched: OfficeWorkflow;
  /** When set, GenericAgent should return this and skip the default path. */
  terminal?: TurnResult;
  packToolsInvoked?: string[];
  stepsRun: string[];
};

function hourInTimezone(now: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-AU", {
      timeZone,
      hour: "numeric",
      hour12: false,
    }).formatToParts(now);
    const hour = parts.find((p) => p.type === "hour")?.value;
    const n = hour != null ? Number(hour) : NaN;
    return Number.isFinite(n) ? n % 24 : now.getUTCHours();
  } catch {
    return now.getUTCHours();
  }
}

function isAfterHours(
  trigger: Extract<WorkflowTrigger, { kind: "after_hours" }>,
  now: Date,
): boolean {
  const hour = hourInTimezone(now, trigger.timezone || "Australia/Sydney");
  const start = trigger.startHour ?? 9;
  const end = trigger.endHour ?? 17;
  if (start === end) return false;
  if (start < end) {
    return hour < start || hour >= end;
  }
  // Overnight window (e.g. 22–6 means "open" 22→6; after-hours is outside).
  return hour >= end && hour < start;
}

function channelAllowed(
  channels: string[] | undefined,
  channel: string,
): boolean {
  if (!channels || channels.length === 0) return true;
  return channels.map((c) => c.toLowerCase()).includes(channel.toLowerCase());
}

export function workflowMatchesTrigger(
  workflow: OfficeWorkflow,
  ctx: WorkflowMatchContext,
  phase: WorkflowMatchPhase,
): boolean {
  if (!workflow.enabled) return false;
  if (
    workflow.bindToPackId != null &&
    workflow.bindToPackId !== "" &&
    workflow.bindToPackId !== ctx.packId
  ) {
    return false;
  }

  const trigger = workflow.trigger;
  const now = ctx.now ?? new Date();

  switch (trigger.kind) {
    case "empty_retrieve":
      return phase === "empty_retrieve";
    case "intent_keyword": {
      if (phase !== "pre_retrieve") return false;
      if (!channelAllowed(trigger.channels, ctx.channel)) return false;
      const q = ctx.query.toLowerCase();
      return trigger.keywords.some((k) => q.includes(k.toLowerCase()));
    }
    case "case_channel": {
      if (phase !== "pre_retrieve") return false;
      return channelAllowed(trigger.channels, ctx.channel);
    }
    case "after_hours": {
      if (phase !== "pre_retrieve") return false;
      if (!channelAllowed(trigger.channels, ctx.channel)) return false;
      return isAfterHours(trigger, now);
    }
    default:
      return false;
  }
}

/** First enabled matching workflow wins. */
export function selectMatchingWorkflow(
  workflows: readonly OfficeWorkflow[],
  ctx: WorkflowMatchContext,
  phase: WorkflowMatchPhase,
): OfficeWorkflow | null {
  for (const wf of workflows) {
    if (workflowMatchesTrigger(wf, ctx, phase)) return wf;
  }
  return null;
}

export type WorkflowRunnerDeps = {
  toolBus: ToolBus;
  audit: AuditWriter;
  activity: ActivityWriter;
  budgets: BudgetTracker;
  openHitlPause?: (args: {
    officeId: string;
    caseId: string;
    actor: string;
    reason: EscalationReason;
  }) => Promise<void>;
  softEscalateOpensHitl?: boolean;
  employeeName?: string;
};

function renderTemplate(
  body: string,
  employeeName: string | undefined,
): string {
  return body.replaceAll("{{employee}}", employeeName ?? "our AI employee");
}

/**
 * Execute a matched workflow's steps.
 * Terminal when escalate / hitl_approve / message_template (last effective outbound).
 * `retrieve` alone does not terminal — caller may continue cite-or-refuse.
 */
export async function runOfficeWorkflow(args: {
  workflow: OfficeWorkflow;
  ctx: WorkflowMatchContext;
  turnId: string;
  deps: WorkflowRunnerDeps;
  needsDisclosure?: boolean;
  disclosurePrefix?: string;
}): Promise<WorkflowRunResult> {
  const { workflow, ctx, turnId, deps } = args;
  const stepsRun: string[] = [];
  const packToolsInvoked: string[] = [];
  let lastReply: string | undefined;
  let terminal: TurnResult | undefined;

  await deps.audit.append({
    officeId: ctx.officeId,
    caseId: ctx.caseId,
    actor: "employee",
    type: "workflow.matched",
    payload: {
      workflowId: workflow.id,
      name: workflow.name,
      trigger: workflow.trigger.kind,
      templateKey: workflow.templateKey,
    },
  });
  await deps.activity.emit({
    officeId: ctx.officeId,
    caseId: ctx.caseId,
    turnId,
    type: "agent.drafting",
    statusLine: `Workflow · ${workflow.name}`,
    payload: { workflowId: workflow.id },
  });

  for (const step of workflow.steps) {
    const stepResult = await runStep({
      step,
      workflow,
      ctx,
      turnId,
      deps,
      needsDisclosure: args.needsDisclosure,
      disclosurePrefix: args.disclosurePrefix,
      priorReply: lastReply,
    });
    stepsRun.push(step.id);
    if (stepResult.packTool) packToolsInvoked.push(stepResult.packTool);
    if (stepResult.replyBody) lastReply = stepResult.replyBody;
    if (stepResult.terminal) {
      terminal = stepResult.terminal;
      break;
    }
  }

  // Message-only workflows (no escalate) still terminal with outbound.
  if (!terminal && lastReply) {
    terminal = {
      turnId,
      outcome: "grounded",
      replyBody: lastReply,
      reason: "workflow",
    };
  }

  await deps.audit.append({
    officeId: ctx.officeId,
    caseId: ctx.caseId,
    actor: "employee",
    type: terminal ? "workflow.completed" : "workflow.skipped",
    payload: {
      workflowId: workflow.id,
      stepsRun,
      terminal: Boolean(terminal),
      outcome: terminal?.outcome,
    },
  });

  return {
    matched: workflow,
    terminal,
    packToolsInvoked: packToolsInvoked.length ? packToolsInvoked : undefined,
    stepsRun,
  };
}

async function runStep(args: {
  step: WorkflowStep;
  workflow: OfficeWorkflow;
  ctx: WorkflowMatchContext;
  turnId: string;
  deps: WorkflowRunnerDeps;
  needsDisclosure?: boolean;
  disclosurePrefix?: string;
  priorReply?: string;
}): Promise<{
  terminal?: TurnResult;
  replyBody?: string;
  packTool?: string;
}> {
  const { step, workflow, ctx, turnId, deps, priorReply } = args;

  await deps.audit.append({
    officeId: ctx.officeId,
    caseId: ctx.caseId,
    actor: "employee",
    type: "workflow.step",
    payload: {
      workflowId: workflow.id,
      stepId: step.id,
      type: step.type,
      tool: step.tool,
    },
  });

  switch (step.type) {
    case "retrieve": {
      if (!deps.budgets.canInvokeTool()) {
        return {
          terminal: {
            turnId,
            outcome: "error",
            reason: "budget_exceeded",
          },
        };
      }
      try {
        await deps.toolBus.invoke("search_kb", {
          officeId: ctx.officeId,
          query: ctx.query,
          k: 3,
        });
      } catch {
        // Non-fatal — later steps / cite path may still run.
      }
      return {};
    }
    case "invoke_tool": {
      if (!step.tool) return {};
      if (!deps.budgets.canInvokeTool()) {
        return {
          terminal: {
            turnId,
            outcome: "error",
            reason: "budget_exceeded",
          },
        };
      }
      const input = {
        ...(step.toolInput ?? {}),
        officeId: ctx.officeId,
        caseId: ctx.caseId,
        channel: ctx.channel,
        query: ctx.query,
      };
      try {
        await deps.toolBus.invoke(step.tool, input);
        return { packTool: step.tool };
      } catch {
        return {};
      }
    }
    case "message_template": {
      const raw = step.body?.trim() || "Thanks — we've received your message.";
      const body = args.needsDisclosure
        ? (args.disclosurePrefix ?? "") +
          renderTemplate(raw, deps.employeeName)
        : renderTemplate(raw, deps.employeeName);
      if (!deps.budgets.canInvokeTool()) {
        return {
          terminal: {
            turnId,
            outcome: "error",
            reason: "budget_exceeded",
          },
        };
      }
      try {
        await deps.toolBus.invoke("send_channel", {
          officeId: ctx.officeId,
          caseId: ctx.caseId,
          body,
        });
      } catch {
        // continue — may still escalate
      }
      await deps.audit.append({
        officeId: ctx.officeId,
        caseId: ctx.caseId,
        actor: "employee",
        type: "message.outbound",
        payload: {
          outcome: "workflow",
          workflowId: workflow.id,
          channelHint: step.channelHint,
        },
      });
      return { replyBody: body };
    }
    case "wait": {
      // Must: stub only — record intended delay; no scheduler.
      await deps.activity.emit({
        officeId: ctx.officeId,
        caseId: ctx.caseId,
        turnId,
        type: "agent.listening",
        statusLine: `Wait stub · ${step.waitMinutes ?? 0}m`,
        payload: {
          workflowId: workflow.id,
          waitMinutes: step.waitMinutes ?? 0,
        },
      });
      return {};
    }
    case "set_guardrail": {
      await deps.audit.append({
        officeId: ctx.officeId,
        caseId: ctx.caseId,
        actor: "employee",
        type: "workflow.step",
        payload: {
          workflowId: workflow.id,
          stepId: step.id,
          type: "set_guardrail",
          spendCapAud:
            step.spendCapAud ?? workflow.guardrails?.spendCapAud ?? null,
        },
      });
      return {};
    }
    case "escalate":
    case "hitl_approve": {
      const reason = normalizeEscalationReason(
        step.reason ??
          (step.type === "hitl_approve" ? "spend_cap" : "other"),
      );
      const notice =
        priorReply ??
        (step.type === "hitl_approve"
          ? "I've paused this for human approval."
          : "I've escalated this to a human colleague.");
      // Prefer prior message_template; otherwise send a short notice before pause.
      if (!priorReply && deps.budgets.canInvokeTool()) {
        const body = args.needsDisclosure
          ? (args.disclosurePrefix ?? "") + notice
          : notice;
        try {
          await deps.toolBus.invoke("send_channel", {
            officeId: ctx.officeId,
            caseId: ctx.caseId,
            body,
          });
        } catch {
          // still open HITL
        }
      }
      if (deps.openHitlPause && deps.softEscalateOpensHitl !== false) {
        await deps.openHitlPause({
          officeId: ctx.officeId,
          caseId: ctx.caseId,
          actor: "escalate-hitl",
          reason,
        });
      }
      await deps.activity.emit({
        officeId: ctx.officeId,
        caseId: ctx.caseId,
        turnId,
        type: "agent.escalating",
        statusLine:
          step.type === "hitl_approve"
            ? "Paused — approval needed"
            : "Escalating",
        payload: { reason, workflowId: workflow.id },
      });
      await deps.audit.append({
        officeId: ctx.officeId,
        caseId: ctx.caseId,
        actor: "employee",
        type: "answer.escalated",
        payload: {
          reason,
          workflowId: workflow.id,
          via: step.type,
        },
      });
      return {
        terminal: {
          turnId,
          outcome: "escalated",
          replyBody: notice,
          reason,
        },
        replyBody: notice,
      };
    }
    default:
      return {};
  }
}
