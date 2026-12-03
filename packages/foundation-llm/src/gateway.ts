export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

/** Opaque tool advertised to native-tool providers (Bedrock Converse toolConfig). */
export type LlmToolSpec = {
  name: string;
  description: string;
  /** JSON Schema object for tool input (`toolSpec.inputSchema.json`). */
  inputSchema?: Record<string, unknown>;
};

/** One model-requested tool call from a native tool_use response. */
export type LlmToolCall = {
  id: string;
  name: string;
  input: Record<string, unknown>;
};

export type ChatRequest = {
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /**
   * When set, providers with `supportsNativeTools` pass these to the model
   * (Bedrock Converse `toolConfig`) and may return `toolCalls`.
   * Mock / Anthropic fallback ignore tools.
   */
  tools?: LlmToolSpec[];
  /**
   * Bedrock toolChoice; default auto when tools are present.
   * `none` omits toolConfig so the model cannot call tools.
   */
  toolChoice?: "auto" | "any" | "none";
};

export type ChatResponse = {
  content: string;
  inputTokens?: number;
  outputTokens?: number;
  model?: string;
  /** Provider stop reason (e.g. Bedrock `tool_use` / `end_turn`). */
  stopReason?: string;
  /** Native tool_use requests (Bedrock). Empty/absent when none. */
  toolCalls?: LlmToolCall[];
};

export type Chunk = {
  delta: string;
};

/**
 * LlmGateway — Bedrock Claude (ap-southeast-2) primary.
 * Local/dev uses MockLlmGateway behind this interface.
 */
export interface LlmGateway {
  complete(req: ChatRequest): Promise<ChatResponse>;
  stream?(req: ChatRequest): AsyncIterable<Chunk>;
  embed(texts: string[]): Promise<number[][]>;
  /**
   * When true, `complete({ tools })` may return `toolCalls` (Bedrock Converse).
   * Mock / Anthropic fallback leave this false/undefined so GenericAgent keeps
   * host `routePackTool` for CI.
   */
  readonly supportsNativeTools?: boolean;
}
