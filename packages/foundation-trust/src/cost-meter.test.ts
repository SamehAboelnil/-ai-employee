import { describe, expect, it } from "vitest";
import { InMemoryCostMeter } from "./cost-meter.js";

describe("InMemoryCostMeter", () => {
  it("accumulates tokens and messages per office/day", () => {
    const meter = new InMemoryCostMeter();
    const office = "11111111-1111-4111-8111-111111111111";
    meter.recordLlmTokens(office, 100);
    meter.recordEmbedTokens(office, 20);
    meter.recordMessages(office, 2);
    meter.recordSmsSegments(office, 1);
    const snap = meter.snapshot(office);
    expect(snap.llmTokens).toBe(100);
    expect(snap.embedTokens).toBe(20);
    expect(snap.messages).toBe(2);
    expect(snap.smsSegments).toBe(1);
    expect(snap.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
