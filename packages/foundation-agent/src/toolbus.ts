import type { FoundationTool } from "@ai-employee/foundation-contracts";
import { FoundationToolSchema } from "@ai-employee/foundation-contracts";

export type ToolHandler = (input: Record<string, unknown>) => Promise<unknown>;

const ALLOWED = new Set<FoundationTool>(FoundationToolSchema.options);

/**
 * ToolBus — exactly five tools. Zod-validated names; no raw provider HTTP from prompts.
 */
export class ToolBus {
  private handlers = new Map<FoundationTool, ToolHandler>();

  register(name: FoundationTool, handler: ToolHandler): void {
    if (!ALLOWED.has(name)) {
      throw new Error(`Unknown foundation tool: ${name}`);
    }
    this.handlers.set(name, handler);
  }

  async invoke(name: string, input: Record<string, unknown>): Promise<unknown> {
    const parsed = FoundationToolSchema.safeParse(name);
    if (!parsed.success) {
      throw new Error(`Tool not allowed: ${name}`);
    }
    const handler = this.handlers.get(parsed.data);
    if (!handler) throw new Error(`Tool not registered: ${name}`);
    return handler(input);
  }

  list(): FoundationTool[] {
    return [...this.handlers.keys()];
  }
}
