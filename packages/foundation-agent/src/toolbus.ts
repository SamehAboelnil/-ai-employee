import type {
  ActivityEvent,
  AuditEvent,
  FoundationTool,
} from "@ai-employee/foundation-contracts";
import {
  FoundationToolSchema,
  ToolInputSchemas,
} from "@ai-employee/foundation-contracts";
import type { ActivityWriter, AuditWriter } from "@ai-employee/foundation-audit";
import type { BudgetTracker } from "./budgets.js";

export type ToolHandler = (input: Record<string, unknown>) => Promise<unknown>;

export type ToolBusHooks = {
  audit?: AuditWriter;
  activity?: ActivityWriter;
  budgets?: BudgetTracker;
  /** Context for audit/activity rows when invoking tools. */
  ctx?: {
    officeId: string;
    caseId?: string;
    turnId?: string;
    actor?: string;
  };
};

const ALLOWED = new Set<FoundationTool>(FoundationToolSchema.options);

/**
 * ToolBus — exactly five tools. Zod-validated names + inputs;
 * every invoke → tool.requested / tool.completed (+ optional activity).
 * No raw provider HTTP from prompts.
 */
export class ToolBus {
  private handlers = new Map<FoundationTool, ToolHandler>();
  private hooks: ToolBusHooks = {};

  setHooks(hooks: ToolBusHooks): void {
    this.hooks = hooks;
  }

  register(name: FoundationTool, handler: ToolHandler): void {
    if (!ALLOWED.has(name)) {
      throw new Error(`Unknown foundation tool: ${name}`);
    }
    this.handlers.set(name, handler);
  }

  async invoke(name: string, input: Record<string, unknown>): Promise<unknown> {
    const parsedName = FoundationToolSchema.safeParse(name);
    if (!parsedName.success) {
      throw new Error(`Tool not allowed: ${name}`);
    }
    const tool = parsedName.data;

    const schema = ToolInputSchemas[tool];
    const parsedInput = schema.safeParse(input);
    if (!parsedInput.success) {
      throw new Error(
        `Invalid input for ${tool}: ${parsedInput.error.message}`,
      );
    }

    const handler = this.handlers.get(tool);
    if (!handler) throw new Error(`Tool not registered: ${tool}`);

    const budgets = this.hooks.budgets;
    if (budgets && !budgets.canInvokeTool()) {
      throw new Error(`Budget exceeded before ${tool}`);
    }

    const ctx = this.hooks.ctx;
    const actor = ctx?.actor ?? "employee";

    if (ctx?.officeId && this.hooks.audit) {
      await this.hooks.audit.append({
        officeId: ctx.officeId,
        caseId: ctx.caseId,
        actor,
        type: "tool.requested",
        payload: { tool, input: redactToolInput(tool, parsedInput.data) },
      } as Omit<AuditEvent, "id" | "createdAt">);
    }

    budgets?.recordTool();

    try {
      const result = await handler(
        parsedInput.data as unknown as Record<string, unknown>,
      );

      if (ctx?.officeId && this.hooks.audit) {
        await this.hooks.audit.append({
          officeId: ctx.officeId,
          caseId: ctx.caseId,
          actor,
          type: "tool.completed",
          payload: {
            tool,
            ok: true,
            summary: summarizeResult(tool, result),
          },
        } as Omit<AuditEvent, "id" | "createdAt">);
      }

      if (
        ctx?.officeId &&
        ctx.caseId &&
        ctx.turnId &&
        this.hooks.activity &&
        (tool === "search_kb" || tool === "get_chunk")
      ) {
        await this.hooks.activity.emit({
          officeId: ctx.officeId,
          caseId: ctx.caseId,
          turnId: ctx.turnId,
          type: "tool.kb.retrieve",
          payload: summarizeResult(tool, result),
        } as Omit<ActivityEvent, "id" | "createdAt">);
      }

      return result;
    } catch (err) {
      if (ctx?.officeId && this.hooks.audit) {
        await this.hooks.audit.append({
          officeId: ctx.officeId,
          caseId: ctx.caseId,
          actor,
          type: "tool.completed",
          payload: {
            tool,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
        } as Omit<AuditEvent, "id" | "createdAt">);
      }
      throw err;
    }
  }

  list(): FoundationTool[] {
    return [...this.handlers.keys()];
  }
}

function redactToolInput(
  tool: FoundationTool,
  input: unknown,
): Record<string, unknown> {
  if (!input || typeof input !== "object") return {};
  const copy = { ...(input as Record<string, unknown>) };
  if (tool === "send_channel" && typeof copy.body === "string") {
    copy.body = `[${copy.body.length} chars]`;
  }
  return copy;
}

function summarizeResult(
  tool: FoundationTool,
  result: unknown,
): Record<string, unknown> {
  if (tool === "search_kb" && Array.isArray(result)) {
    return {
      hits: result.length,
      chunkIds: result.map((r) =>
        r && typeof r === "object" && "chunkId" in r
          ? String((r as { chunkId: unknown }).chunkId)
          : "",
      ),
    };
  }
  if (tool === "get_chunk") {
    if (result && typeof result === "object" && "chunkId" in result) {
      return { chunkId: String((result as { chunkId: unknown }).chunkId) };
    }
    return { found: false };
  }
  if (result && typeof result === "object") {
    return { ok: Boolean((result as { ok?: unknown }).ok ?? true) };
  }
  return {};
}
