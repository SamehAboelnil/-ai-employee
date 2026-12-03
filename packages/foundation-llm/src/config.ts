/**
 * LLM config — Bedrock Claude (ap-southeast-2) primary.
 * Exact model IDs remain spike-configurable; pin via env.
 */
export type LlmMode = "mock" | "bedrock" | "anthropic";

export type LlmConfig = {
  mode: LlmMode;
  region: string;
  /** Claude Sonnet-class model / inference profile ID on Bedrock. */
  chatModelId: string;
  /** Embedding model ID on Bedrock (AU when available). */
  embedModelId: string;
  /** Non-AU Anthropic/OpenAI fallback — OFF by default. */
  allowNonAuFallback: boolean;
  anthropicApiKey?: string;
  anthropicBaseUrl?: string;
  anthropicModelId?: string;
  defaultMaxTokens: number;
};

export function loadLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const mode = (env.LLM_MODE ?? "mock").toLowerCase() as LlmMode;
  const allowNonAuFallback =
    (env.LLM_ALLOW_NON_AU_FALLBACK ?? "false").toLowerCase() === "true";

  return {
    mode: mode === "bedrock" || mode === "anthropic" || mode === "mock" ? mode : "mock",
    region: env.AWS_REGION ?? env.BEDROCK_REGION ?? "ap-southeast-2",
    chatModelId:
      env.BEDROCK_CHAT_MODEL_ID ??
      "anthropic.claude-3-5-sonnet-20241022-v2:0",
    embedModelId:
      env.BEDROCK_EMBED_MODEL_ID ?? "amazon.titan-embed-text-v2:0",
    allowNonAuFallback,
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    anthropicBaseUrl: env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com",
    anthropicModelId: env.ANTHROPIC_MODEL_ID ?? "claude-3-5-sonnet-20241022",
    defaultMaxTokens: Number(env.LLM_MAX_TOKENS ?? 1024),
  };
}
