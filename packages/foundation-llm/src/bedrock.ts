import {
  BedrockRuntimeClient,
  ConverseCommand,
  InvokeModelCommand,
  type Message as BedrockMessage,
} from "@aws-sdk/client-bedrock-runtime";
import {
  redactForLlmInput,
  redactForLlmOutput,
} from "@ai-employee/foundation-trust";
import type { LlmConfig } from "./config.js";
import type {
  ChatRequest,
  ChatResponse,
  Chunk,
  LlmGateway,
} from "./gateway.js";
import { noopMeter, type TokenMeter } from "./meter.js";

export type BedrockLlmOptions = {
  config: LlmConfig;
  meter?: TokenMeter;
  /** Optional officeId for metering when request does not carry one. */
  officeId?: string;
  client?: BedrockRuntimeClient;
};

/**
 * Claude via Amazon Bedrock Runtime (Converse) — primary LlmGateway.
 * Secrets via task role / AWS profile; never Case JSON.
 */
export class BedrockLlmGateway implements LlmGateway {
  private client: BedrockRuntimeClient;
  private config: LlmConfig;
  private meter: TokenMeter;
  private officeId?: string;

  constructor(opts: BedrockLlmOptions) {
    this.config = opts.config;
    this.meter = opts.meter ?? noopMeter;
    this.officeId = opts.officeId;
    this.client =
      opts.client ??
      new BedrockRuntimeClient({ region: opts.config.region });
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    const { system, messages } = splitMessages(req.messages);
    const command = new ConverseCommand({
      modelId: this.config.chatModelId,
      system: system ? [{ text: redactForLlmInput(system) }] : undefined,
      messages,
      inferenceConfig: {
        maxTokens: req.maxTokens ?? this.config.defaultMaxTokens,
        temperature: req.temperature ?? 0.2,
      },
    });

    const out = await this.client.send(command);
    const content = redactForLlmOutput(
      out.output?.message?.content
        ?.map((block) => ("text" in block && block.text ? block.text : ""))
        .join("") ?? "",
    );

    const inputTokens = out.usage?.inputTokens ?? 0;
    const outputTokens = out.usage?.outputTokens ?? 0;
    await this.meter.recordLlmTokens(
      this.officeId,
      inputTokens + outputTokens,
    );

    return {
      content,
      inputTokens,
      outputTokens,
      model: this.config.chatModelId,
    };
  }

  async *stream(req: ChatRequest): AsyncIterable<Chunk> {
    // ConverseStream can be wired later; for M0 buffer via complete.
    const full = await this.complete(req);
    yield { delta: full.content };
  }

  async embed(texts: string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    let totalTokens = 0;

    for (const text of texts) {
      const body = JSON.stringify({
        inputText: redactForLlmInput(text),
        dimensions: 1024,
        normalize: true,
      });
      const command = new InvokeModelCommand({
        modelId: this.config.embedModelId,
        contentType: "application/json",
        accept: "application/json",
        body: new TextEncoder().encode(body),
      });
      const res = await this.client.send(command);
      const parsed = JSON.parse(new TextDecoder().decode(res.body)) as {
        embedding?: number[];
        inputTextTokenCount?: number;
      };
      if (!parsed.embedding) {
        throw new Error("Bedrock embed response missing embedding");
      }
      vectors.push(parsed.embedding);
      totalTokens += parsed.inputTextTokenCount ?? estimateTokens(text);
    }

    await this.meter.recordEmbedTokens(this.officeId, totalTokens);
    return vectors;
  }
}

function splitMessages(
  messages: ChatRequest["messages"],
): { system?: string; messages: BedrockMessage[] } {
  const systemParts: string[] = [];
  const out: BedrockMessage[] = [];

  for (const m of messages) {
    if (m.role === "system") {
      systemParts.push(redactForLlmInput(m.content));
      continue;
    }
    out.push({
      role: m.role === "assistant" ? "assistant" : "user",
      content: [{ text: redactForLlmInput(m.content) }],
    });
  }

  // Bedrock requires alternating user/assistant; merge consecutive same-role.
  const merged: BedrockMessage[] = [];
  for (const msg of out) {
    const last = merged.at(-1);
    if (last && last.role === msg.role) {
      const prevText =
        last.content?.map((c) => ("text" in c ? c.text ?? "" : "")).join("") ??
        "";
      const nextText =
        msg.content?.map((c) => ("text" in c ? c.text ?? "" : "")).join("") ??
        "";
      last.content = [{ text: `${prevText}\n${nextText}` }];
    } else {
      merged.push(msg);
    }
  }

  if (merged.length === 0 || merged[0]?.role !== "user") {
    merged.unshift({ role: "user", content: [{ text: "(empty)" }] });
  }

  return {
    system: systemParts.length ? systemParts.join("\n") : undefined,
    messages: merged,
  };
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
