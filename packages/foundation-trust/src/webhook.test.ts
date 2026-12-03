import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEBHOOK_REPLAY_SKEW_SECONDS,
  ReplayGuard,
  isTwilioSignatureProvider,
  isWithinReplayWindow,
  signTwilioRequest,
  signWebhookBody,
  verifyTwilioRequest,
  verifyWebhookSignature,
} from "./webhook.js";

describe("replay window", () => {
  it("accepts missing timestamp", () => {
    expect(isWithinReplayWindow({})).toBe(true);
  });

  it("rejects skew beyond max", () => {
    const now = 1_700_000_000;
    expect(
      isWithinReplayWindow({
        timestamp: now - DEFAULT_WEBHOOK_REPLAY_SKEW_SECONDS - 1,
        nowSeconds: now,
      }),
    ).toBe(false);
  });

  it("ReplayGuard blocks duplicate keys inside TTL", () => {
    const guard = new ReplayGuard({ ttlSeconds: 60 });
    expect(guard.claim("sig:abc", 1_000)).toBe(true);
    expect(guard.claim("sig:abc", 1_500)).toBe(false);
    expect(guard.claim("sig:abc", 1_000 + 61_000)).toBe(true);
  });
});

describe("HMAC + Twilio verify", () => {
  const raw = Buffer.from('{"MessageSid":"SM1"}', "utf8");
  const secret = "dev-webhook-secret";

  it("verifies HMAC and enforces replay skew", () => {
    const sig = signWebhookBody(raw, secret);
    expect(verifyWebhookSignature({ raw, signature: sig, secret })).toBe(true);
    expect(
      verifyWebhookSignature({
        raw,
        signature: sig,
        secret,
        timestamp: 100,
        nowSeconds: 100 + 10_000,
        maxSkewSeconds: 300,
      }),
    ).toBe(false);
  });

  it("verifies Twilio signature with optional timestamp window", () => {
    const authToken = "twilio-auth-token-fixture";
    const url = "https://example.ngrok-free.app/v1/webhooks/twilio";
    const params = {
      MessageSid: "SM123",
      From: "+61400000000",
      Body: "hi",
    };
    const signature = signTwilioRequest({ authToken, url, params });
    expect(
      verifyTwilioRequest({ authToken, signature, url, params }),
    ).toBe(true);
    expect(
      verifyTwilioRequest({
        authToken,
        signature,
        url,
        params,
        timestamp: 1,
        nowSeconds: 10_000,
        maxSkewSeconds: 300,
      }),
    ).toBe(false);
  });

  it("classifies Twilio signature providers", () => {
    expect(isTwilioSignatureProvider("twilio")).toBe(true);
    expect(isTwilioSignatureProvider("twilio-whatsapp")).toBe(true);
    expect(isTwilioSignatureProvider("sms")).toBe(true);
    expect(isTwilioSignatureProvider("postmark")).toBe(false);
  });
});
