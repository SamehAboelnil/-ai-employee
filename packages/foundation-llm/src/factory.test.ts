import { describe, expect, it } from "vitest";
import { createLlmGateway } from "./factory.js";
import { loadLlmConfig } from "./config.js";
import { MockLlmGateway } from "./mock.js";
import { InMemoryTokenMeter } from "./meter.js";

describe("loadLlmConfig", () => {
  it("defaults to mock + Sydney region", () => {
    const cfg = loadLlmConfig({});
    expect(cfg.mode).toBe("mock");
    expect(cfg.region).toBe("ap-southeast-2");
    expect(cfg.allowNonAuFallback).toBe(false);
  });

  it("honors bedrock mode and model pin", () => {
    const cfg = loadLlmConfig({
      LLM_MODE: "bedrock",
      BEDROCK_CHAT_MODEL_ID: "anthropic.claude-test",
    });
    expect(cfg.mode).toBe("bedrock");
    expect(cfg.chatModelId).toBe("anthropic.claude-test");
  });
});

describe("createLlmGateway", () => {
  it("redacts secrets on mock LLM input before drafting", async () => {
    const gw = new MockLlmGateway();
    const res = await gw.complete({
      messages: [
        { role: "system", content: "Echo the user message." },
        {
          role: "user",
          content:
            'api_key: supersecret123 and Bearer sk-abcdefghijklmnopqrst — what now?',
        },
      ],
    });
    expect(res.content).not.toMatch(/supersecret/);
    expect(res.content).not.toMatch(/sk-abcdefghijklmnop/);
    expect(res.content).toContain("[REDACTED_SECRET]");
  });

  it("returns mock by default", async () => {
    const meter = new InMemoryTokenMeter();
    const gw = createLlmGateway({
      env: { LLM_MODE: "mock" },
      meter,
      officeId: "11111111-1111-4111-8111-111111111111",
    });
    expect(gw).toBeInstanceOf(MockLlmGateway);
    const res = await gw.complete({
      messages: [
        { role: "system", content: "EXCERPT: Hours are 9-5\nCite: Handbook" },
        { role: "user", content: "What are office hours?" },
      ],
    });
    expect(res.content).toContain("Hours are 9-5");
    expect(res.model).toBe("mock");
    expect(meter.llm.get("11111111-1111-4111-8111-111111111111")).toBeGreaterThan(
      0,
    );
  });

  it("refuses when system asks REFUSE", async () => {
    const gw = createLlmGateway({ env: { LLM_MODE: "mock" } });
    const res = await gw.complete({
      messages: [
        { role: "system", content: "REFUSE — no knowledge hits" },
        { role: "user", content: "secret vault combo?" },
      ],
    });
    expect(res.content.toLowerCase()).toContain("escalate");
  });

  it("blocks anthropic without non-AU flag", () => {
    const gw = createLlmGateway({
      env: { LLM_MODE: "anthropic", LLM_ALLOW_NON_AU_FALLBACK: "false" },
    });
    expect(gw).toBeInstanceOf(MockLlmGateway);
  });

  it("constructs bedrock gateway when requested", () => {
    const gw = createLlmGateway({
      env: {
        LLM_MODE: "bedrock",
        AWS_REGION: "ap-southeast-2",
      },
    });
    // Client constructs lazily; gateway class should be Bedrock.
    expect(gw.constructor.name).toBe("BedrockLlmGateway");
  });
});
