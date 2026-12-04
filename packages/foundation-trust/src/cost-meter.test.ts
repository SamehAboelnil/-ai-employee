import { describe, expect, it, vi } from "vitest";
import { InMemoryCostMeter, PostgresCostMeter } from "./cost-meter.js";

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

describe("PostgresCostMeter", () => {
  it("write-through upserts and soft-warns without blocking", async () => {
    const upserts: unknown[] = [];
    const warns: unknown[] = [];
    const meter = new PostgresCostMeter({
      softWarnLlmTokens: 50,
      onSoftWarn: (snap) => warns.push(snap),
      upsert: async (snap) => {
        upserts.push(snap);
      },
    });
    const office = "11111111-1111-4111-8111-111111111111";
    meter.recordLlmTokens(office, 60);
    await vi.waitFor(() => expect(upserts.length).toBe(1));
    expect(meter.snapshot(office).llmTokens).toBe(60);
    expect(warns.length).toBe(1);
  });
});
