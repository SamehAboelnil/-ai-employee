/**
 * Per-office cost meters — increments llm_tokens / embed_tokens.
 * Persistence is owned by callers (db/cost_meters); gateway only notifies.
 */
export type TokenMeter = {
  recordLlmTokens(officeId: string | undefined, tokens: number): void | Promise<void>;
  recordEmbedTokens(officeId: string | undefined, tokens: number): void | Promise<void>;
};

export class InMemoryTokenMeter implements TokenMeter {
  llm = new Map<string, number>();
  embed = new Map<string, number>();

  recordLlmTokens(officeId: string | undefined, tokens: number): void {
    const key = officeId ?? "_global";
    this.llm.set(key, (this.llm.get(key) ?? 0) + tokens);
  }

  recordEmbedTokens(officeId: string | undefined, tokens: number): void {
    const key = officeId ?? "_global";
    this.embed.set(key, (this.embed.get(key) ?? 0) + tokens);
  }
}

export const noopMeter: TokenMeter = {
  recordLlmTokens() {},
  recordEmbedTokens() {},
};
