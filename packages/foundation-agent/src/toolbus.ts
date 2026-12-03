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

const FOUNDATION = new Set<FoundationTool>(FoundationToolSchema.options);

/**
 * ToolBus — five Foundation tools (Zod-validated) plus optional opaque pack tools.
 * Pack handlers are bound per turn when the employee has a packId; packs own
 * their input validation. Every invoke → tool.requested / tool.completed.
 */
export class ToolBus {
  private foundationHandlers = new Map<FoundationTool, ToolHandler>();
  private packHandlers = new Map<string, ToolHandler>();
  private hooks: ToolBusHooks = {};

  setHooks(hooks: ToolBusHooks): void {
    this.hooks = hooks;
  }

  /** Register one of the five Foundation tools. */
  register(name: FoundationTool, handler: ToolHandler): void {
    if (!FOUNDATION.has(name)) {
      throw new Error(`Unknown foundation tool: ${name}`);
    }
    this.foundationHandlers.set(name, handler);
  }

  /**
   * Register an opaque vertical pack tool for the current turn.
   * Name must not collide with a Foundation tool.
   */
  registerPack(name: string, handler: ToolHandler): void {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Pack tool name required");
    if (FOUNDATION.has(trimmed as FoundationTool)) {
      throw new Error(`Pack tool collides with foundation tool: ${trimmed}`);
    }
    this.packHandlers.set(trimmed, handler);
  }

  /** Drop all pack tools (called at the start of each turn bind). */
  clearPackTools(): void {
    this.packHandlers.clear();
  }

  async invoke(name: string, input: Record<string, unknown>): Promise<unknown> {
    const foundationParsed = FoundationToolSchema.safeParse(name);
    if (foundationParsed.success) {
      return this.invokeFoundation(foundationParsed.data, input);
    }
    return this.invokePack(name, input);
  }

  private async invokeFoundation(
    tool: FoundationTool,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    const schema = ToolInputSchemas[tool];
    const parsedInput = schema.safeParse(input);
    if (!parsedInput.success) {
      throw new Error(
        `Invalid input for ${tool}: ${parsedInput.error.message}`,
      );
    }

    const handler = this.foundationHandlers.get(tool);
    if (!handler) throw new Error(`Tool not registered: ${tool}`);

    return this.runHandler(tool, handler, parsedInput.data as Record<string, unknown>, {
      isPack: false,
    });
  }

  private async invokePack(
    name: string,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    const handler = this.packHandlers.get(name);
    if (!handler) throw new Error(`Tool not allowed: ${name}`);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error(`Invalid input for ${name}: expected object`);
    }
    return this.runHandler(name, handler, input, { isPack: true });
  }

  private async runHandler(
    tool: string,
    handler: ToolHandler,
    input: Record<string, unknown>,
    meta: { isPack: boolean },
  ): Promise<unknown> {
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
        payload: {
          tool,
          pack: meta.isPack,
          input: redactToolInput(tool, input),
        },
      } as Omit<AuditEvent, "id" | "createdAt">);
    }

    budgets?.recordTool();

    try {
      const result = await handler(input);

      if (ctx?.officeId && this.hooks.audit) {
        await this.hooks.audit.append({
          officeId: ctx.officeId,
          caseId: ctx.caseId,
          actor,
          type: "tool.completed",
          payload: {
            tool,
            pack: meta.isPack,
            ok: true,
            summary: summarizeResult(tool, result),
          },
        } as Omit<AuditEvent, "id" | "createdAt">);
      }

      if (
        !meta.isPack &&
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
            pack: meta.isPack,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
        } as Omit<AuditEvent, "id" | "createdAt">);
      }
      throw err;
    }
  }

  /** Foundation + pack tools currently registered. */
  list(): string[] {
    return [...this.listFoundation(), ...this.listPack()];
  }

  listFoundation(): FoundationTool[] {
    return [...this.foundationHandlers.keys()];
  }

  listPack(): string[] {
    return [...this.packHandlers.keys()];
  }
}

function redactToolInput(
  tool: string,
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
  tool: string,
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
