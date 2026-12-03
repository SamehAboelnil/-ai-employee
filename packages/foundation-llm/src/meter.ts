import {
  InMemoryCostMeter,
  type CostMeter,
} from "@ai-employee/foundation-trust";

/**
 * Per-office cost meters — increments llm_tokens / embed_tokens.
 * Persistence is owned by callers (db/cost_meters); gateway only notifies.
 * Prefer wrapping a shared `CostMeter` from foundation-trust in the API.
 */
export type TokenMeter = {
  recordLlmTokens(officeId: string | undefined, tokens: number): void | Promise<void>;
  recordEmbedTokens(officeId: string | undefined, tokens: number): void | Promise<void>;
};

export class InMemoryTokenMeter implements TokenMeter {
  llm = new Map<string, number>();
  embed = new Map<string, number>();
  /** Optional shared TrustPlane meter (messages live there too). */
  private cost?: CostMeter;

  constructor(opts?: { cost?: CostMeter }) {
    this.cost = opts?.cost;
  }

  recordLlmTokens(officeId: string | undefined, tokens: number): void {
    const key = officeId ?? "_global";
    this.llm.set(key, (this.llm.get(key) ?? 0) + tokens);
    this.cost?.recordLlmTokens(officeId, tokens);
  }

  recordEmbedTokens(officeId: string | undefined, tokens: number): void {
    const key = officeId ?? "_global";
    this.embed.set(key, (this.embed.get(key) ?? 0) + tokens);
    this.cost?.recordEmbedTokens(officeId, tokens);
  }
}

/** Adapt a TrustPlane `CostMeter` as a gateway `TokenMeter`. */
export function tokenMeterFromCost(cost: CostMeter): TokenMeter {
  return new InMemoryTokenMeter({ cost });
}

export { InMemoryCostMeter };

export const noopMeter: TokenMeter = {
  recordLlmTokens() {},
  recordEmbedTokens() {},
};
