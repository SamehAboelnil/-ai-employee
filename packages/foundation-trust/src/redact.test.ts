import { describe, expect, it } from "vitest";
import {
  redact,
  redactForLlmInput,
  redactForLlmOutput,
  redactPii,
  redactSecrets,
} from "./redact.js";

describe("redact hooks", () => {
  it("scrubs secret-ish tokens on input", () => {
    const raw =
      "key=api_key: supersecret123 and Bearer sk-abcdefghijklmnopqrst and AKIAIOSFODNN7EXAMPLE";
    const out = redactForLlmInput(raw);
    expect(out).not.toMatch(/supersecret/);
    expect(out).toContain("[REDACTED_SECRET]");
  });

  it("scrubs PII-ish patterns on input", () => {
    const raw =
      "Call maya@example.com or +61400000000 or 4111 1111 1111 1111 or TFN 123 456 789";
    const out = redactPii(raw);
    expect(out).toContain("[REDACTED_EMAIL]");
    expect(out).toContain("[REDACTED_PHONE]");
    expect(out).toContain("[REDACTED_CARD]");
    expect(out).toContain("[REDACTED_TFN]");
    expect(out).not.toContain("maya@example.com");
  });

  it("does not eat demo office UUIDs", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(redactPii(`office ${id}`)).toContain(id);
  });

  it("redact() aliases LLM input (secrets + PII)", () => {
    const out = redact("email me at ops@office.au with token=abc");
    expect(out).toContain("[REDACTED_EMAIL]");
  });

  it("LLM output redacts secrets but keeps PII by default", () => {
    const raw = "Reach maya@example.com — api_key: leaked";
    const out = redactForLlmOutput(raw);
    expect(out).toContain("maya@example.com");
    expect(out).toContain("[REDACTED_SECRET]");
  });

  it("LLM output can enable PII for audit exports", () => {
    const out = redactForLlmOutput("maya@example.com", { pii: true });
    expect(out).toBe("[REDACTED_EMAIL]");
  });

  it("redactSecrets leaves emails alone", () => {
    expect(redactSecrets("hi maya@example.com")).toBe("hi maya@example.com");
  });
});
