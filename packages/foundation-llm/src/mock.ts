import type { ChatRequest, ChatResponse, LlmGateway } from "./gateway.js";

/**
 * Local mock — drafts a grounded-looking reply from context snippets
 * without calling Bedrock. Swap for Bedrock gateway in staging.
 */
export class MockLlmGateway implements LlmGateway {
  async complete(req: ChatRequest): Promise<ChatResponse> {
    const system = req.messages.find((m) => m.role === "system")?.content ?? "";
    const user = req.messages.filter((m) => m.role === "user").at(-1)?.content ?? "";

    if (system.includes("REFUSE")) {
      return {
        content:
          "I don't have enough grounded knowledge to answer that. Would you like me to escalate to a human?",
        inputTokens: 40,
        outputTokens: 30,
        model: "mock",
      };
    }

    const excerptMatch = system.match(/EXCERPT:\s*(.+?)(?:\n|$)/s);
    const excerpt = excerptMatch?.[1]?.trim();
    const content = excerpt
      ? `Based on our handbook: ${excerpt.slice(0, 400)}\n\n(Cited from local knowledge.)`
      : `I received: "${user.slice(0, 200)}". Please connect a knowledge source for grounded answers.`;

    return {
      content,
      inputTokens: 80,
      outputTokens: 60,
      model: "mock",
    };
  }

  async embed(texts: string[]): Promise<number[][]> {
    // Deterministic fake 384-d vectors for local fixture retrieve.
    return texts.map((t) => fakeEmbed(t, 384));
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

export function createLlmGateway(): LlmGateway {
  const mode = process.env.LLM_MODE ?? "mock";
  if (mode === "bedrock") {
    // Bedrock client lands in agent-llm lane; mock is default for laptop.
    console.warn(
      "LLM_MODE=bedrock requested but Bedrock client not wired yet — using mock",
    );
  }
  return new MockLlmGateway();
}
