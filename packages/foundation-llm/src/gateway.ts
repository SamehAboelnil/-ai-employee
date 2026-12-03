export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type ChatRequest = {
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
};

export type ChatResponse = {
  content: string;
  inputTokens?: number;
  outputTokens?: number;
  model?: string;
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
}
