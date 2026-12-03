import {
  redactForLlmInput,
  redactForLlmOutput,
} from "@ai-employee/foundation-trust";
import type { LlmConfig } from "./config.js";
import type { ChatRequest, ChatResponse, LlmGateway } from "./gateway.js";
import { noopMeter, type TokenMeter } from "./meter.js";

export type AnthropicFallbackOptions = {
  config: LlmConfig;
  meter?: TokenMeter;
  officeId?: string;
  fetchImpl?: typeof fetch;
};

/**
 * Non-AU Anthropic Messages API — only when LLM_ALLOW_NON_AU_FALLBACK=true.
 * Off by default per residency lock. Native tools not wired (Bedrock path owns tool_use).
 */
export class AnthropicFallbackGateway implements LlmGateway {
  readonly supportsNativeTools = false;

  private config: LlmConfig;
  private meter: TokenMeter;
  private officeId?: string;
  private fetchImpl: typeof fetch;

  constructor(opts: AnthropicFallbackOptions) {
    this.config = opts.config;
    this.meter = opts.meter ?? noopMeter;
    this.officeId = opts.officeId;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    if (!this.config.anthropicApiKey) {
      throw new Error("ANTHROPIC_API_KEY required for non-AU fallback");
    }

    const system = req.messages
      .filter((m) => m.role === "system")
      .map((m) => redactForLlmInput(m.content))
      .join("\n");
    const messages = req.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: redactForLlmInput(m.content),
      }));

    const res = await this.fetchImpl(
      `${this.config.anthropicBaseUrl}/v1/messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": this.config.anthropicApiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: this.config.anthropicModelId,
          max_tokens: req.maxTokens ?? this.config.defaultMaxTokens,
          temperature: req.temperature ?? 0.2,
          system: system || undefined,
          messages,
        }),
      },
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Anthropic fallback failed: ${res.status} ${errText}`);
    }

    const data = (await res.json()) as {
      content?: { type: string; text?: string }[];
      usage?: { input_tokens?: number; output_tokens?: number };
      model?: string;
    };

    const content = redactForLlmOutput(
      data.content
        ?.filter((b) => b.type === "text")
        .map((b) => b.text ?? "")
        .join("") ?? "",
    );

    const inputTokens = data.usage?.input_tokens ?? 0;
    const outputTokens = data.usage?.output_tokens ?? 0;
    await this.meter.recordLlmTokens(
      this.officeId,
      inputTokens + outputTokens,
    );

    return {
      content,
      inputTokens,
      outputTokens,
      model: data.model ?? this.config.anthropicModelId,
    };
  }

  async embed(_texts: string[]): Promise<number[][]> {
    throw new Error(
      "Anthropic fallback does not provide embeddings — use Bedrock or mock",
    );
  }
}
