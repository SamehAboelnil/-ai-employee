import type { AgentBudget } from "@ai-employee/foundation-contracts";

export const DEFAULT_BUDGETS: AgentBudget = {
  maxToolCalls: 6,
  maxLlmCalls: 3,
  maxTokens: 8000,
  wallClockMs: 30_000,
};

export class BudgetTracker {
  readonly budgets: AgentBudget;
  private startedAt: number;
  toolCalls = 0;
  llmCalls = 0;
  tokensUsed = 0;

  constructor(budgets: AgentBudget, startedAt = Date.now()) {
    this.budgets = budgets;
    this.startedAt = startedAt;
  }

  elapsedMs(): number {
    return Date.now() - this.startedAt;
  }

  remainingMs(): number {
    return Math.max(0, this.budgets.wallClockMs - this.elapsedMs());
  }

  canInvokeTool(): boolean {
    return (
      this.toolCalls < this.budgets.maxToolCalls &&
      this.elapsedMs() < this.budgets.wallClockMs
    );
  }

  canInvokeLlm(estimatedTokens = 0): boolean {
    return (
      this.llmCalls < this.budgets.maxLlmCalls &&
      this.tokensUsed + estimatedTokens <= this.budgets.maxTokens &&
      this.elapsedMs() < this.budgets.wallClockMs
    );
  }

  recordTool(): void {
    this.toolCalls += 1;
  }

  recordLlm(tokens?: number): void {
    this.llmCalls += 1;
    if (tokens && tokens > 0) this.tokensUsed += tokens;
  }

  exceededReason(): string | null {
    if (this.toolCalls > this.budgets.maxToolCalls) return "max_tool_calls";
    if (this.llmCalls > this.budgets.maxLlmCalls) return "max_llm_calls";
    if (this.tokensUsed > this.budgets.maxTokens) return "max_tokens";
    if (this.elapsedMs() > this.budgets.wallClockMs) return "wall_clock";
    return null;
  }
}
