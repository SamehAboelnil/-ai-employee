import {
  redactForLlmInput,
  redactForLlmOutput,
} from "@ai-employee/foundation-trust";
import type { ChatRequest, ChatResponse, LlmGateway } from "./gateway.js";
import { noopMeter, type TokenMeter } from "./meter.js";

export type MockLlmOptions = {
  meter?: TokenMeter;
  officeId?: string;
};

/**
 * Local mock — drafts a grounded-looking reply from context snippets
 * without calling Bedrock. Default for laptop / CI.
 * Does not support native tool_use — GenericAgent keeps host `routePackTool`.
 */
export class MockLlmGateway implements LlmGateway {
  readonly supportsNativeTools = false;

  private meter: TokenMeter;
  private officeId?: string;

  constructor(opts: MockLlmOptions = {}) {
    this.meter = opts.meter ?? noopMeter;
    this.officeId = opts.officeId;
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    // Intentionally ignore req.tools — CI uses host routePackTool instead.
    const system = redactForLlmInput(
      req.messages.find((m) => m.role === "system")?.content ?? "",
    );
    const user = redactForLlmInput(
      req.messages.filter((m) => m.role === "user").at(-1)?.content ?? "",
    );

    if (system.includes("REFUSE")) {
      const content = redactForLlmOutput(
        "I don't have enough grounded knowledge to answer that. Would you like me to escalate to a human?",
      );
      await this.meter.recordLlmTokens(this.officeId, 70);
      return {
        content,
        inputTokens: 40,
        outputTokens: 30,
        model: "mock",
      };
    }

    const packMatch = system.match(/PACK_RESULT:\s*(.+?)(?:\n|$)/s);
    const packSummary = packMatch?.[1]?.trim();
    const excerptMatch = system.match(/EXCERPT:\s*(.+?)(?:\nCite:|$)/s);
    const excerpt = excerptMatch?.[1]?.trim();
    const content = redactForLlmOutput(
      excerpt
        ? `Based on our handbook: ${excerpt.slice(0, 400)}\n\n(Cited from local knowledge.)` +
            (packSummary
              ? `\n\nI've also logged this with our office workflow (${packSummary.slice(0, 160)}).`
              : "")
        : packSummary
          ? `Thanks — I've actioned that via our office workflow. Reference: ${packSummary.slice(0, 280)}`
          : `I received: "${user.slice(0, 200)}". Please connect a knowledge source for grounded answers.`,
    );

    await this.meter.recordLlmTokens(this.officeId, 140);
    return {
      content,
      inputTokens: 80,
      outputTokens: 60,
      model: "mock",
    };
  }

  async embed(texts: string[]): Promise<number[][]> {
    const vectors = texts.map((t) => fakeEmbed(redactForLlmInput(t), 384));
    await this.meter.recordEmbedTokens(
      this.officeId,
      texts.reduce((n, t) => n + Math.max(1, Math.ceil(t.length / 4)), 0),
    );
    return vectors;
  }
}

function fakeEmbed(text: string, dims: number): number[] {
  const out = new Array<number>(dims).fill(0);
  for (let i = 0; i < text.length; i++) {
    const idx = text.charCodeAt(i) % dims;
    out[idx] = (out[idx] ?? 0) + 1;
  }
  const norm = Math.sqrt(out.reduce((s, v) => s + v * v, 0)) || 1;
  return out.map((v) => v / norm);
}
