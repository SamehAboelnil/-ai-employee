/**
 * Lightweight shape check — SMS/email/WhatsApp webhook parse + HMAC / Twilio verify.
 * No live Twilio network calls.
 */
import assert from "node:assert/strict";
import {
  ReplayGuard,
  isWithinReplayWindow,
  signTwilioRequest,
  signWebhookBody,
  verifyTwilioRequest,
  verifyWebhookSignature,
} from "@ai-employee/foundation-trust";
import {
  EmailChannelAdapter,
  SmsChannelAdapter,
  WhatsAppChannelAdapter,
  hasTwilioWhatsAppCredentials,
  resolveWhatsAppHireStatus,
  resolveWhatsAppMode,
} from "../dist/index.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";

const sms = new SmsChannelAdapter({ defaultOfficeId: OFFICE });
const email = new EmailChannelAdapter({ defaultOfficeId: OFFICE });

const smsBody = Buffer.from(
  JSON.stringify({
    MessageSid: "SM123",
    From: "+61400000000",
    To: "+61411111111",
    Body: "What are your office hours?",
    OfficeId: OFFICE,
  }),
  "utf8",
);

const smsEvent = sms.parseWebhook(smsBody, {
  "content-type": "application/json",
});
assert.equal(smsEvent.channel, "sms");
assert.equal(smsEvent.provider, "twilio");
assert.equal(smsEvent.providerMessageId, "SM123");

const emailBody = Buffer.from(
  JSON.stringify({
    MessageID: "pm-1",
    From: "maya@example.com",
    Subject: "Hours",
    TextBody: "What are your office hours?",
    OfficeId: OFFICE,
  }),
  "utf8",
);
const emailEvent = email.parseWebhook(emailBody, {});
assert.equal(emailEvent.channel, "email");
assert.equal(emailEvent.provider, "postmark");

const secret = "dev-webhook-secret";
const sig = signWebhookBody(smsBody, secret);
assert.equal(
  verifyWebhookSignature({ raw: smsBody, signature: sig, secret }),
  true,
);
assert.equal(
  verifyWebhookSignature({
    raw: smsBody,
    signature: sig,
    secret,
    timestamp: Math.floor(Date.now() / 1000) - 10_000,
    maxSkewSeconds: 300,
  }),
  false,
);

// --- Twilio WhatsApp: form-encoded inbound fixture ---
const waForm = new URLSearchParams({
  MessageSid: "SMwa-fixture-1",
  AccountSid: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  From: "whatsapp:+61400000001",
  To: "whatsapp:+14155238886",
  Body: "What are your office hours?",
  OfficeId: OFFICE,
  NumMedia: "0",
});
const waRaw = Buffer.from(waForm.toString(), "utf8");
const waStub = new WhatsAppChannelAdapter({
  defaultOfficeId: OFFICE,
  mode: "stub",
  provider: "twilio-whatsapp",
});
const waEvent = waStub.parseWebhook(waRaw, {
  "content-type": "application/x-www-form-urlencoded",
});
assert.equal(waEvent.channel, "whatsapp");
assert.equal(waEvent.provider, "twilio-whatsapp");
assert.equal(waEvent.providerMessageId, "SMwa-fixture-1");
assert.equal(waEvent.customerRef, "+61400000001");
assert.equal(waEvent.body, "What are your office hours?");
assert.equal(waEvent.officeId, OFFICE);

// JSON sandbox inject still parses
const waJson = Buffer.from(
  JSON.stringify({
    MessageSid: "SMwa-json-1",
    From: "whatsapp:+61400000002",
    To: "whatsapp:+14155238886",
    Body: "Hours?",
    OfficeId: OFFICE,
  }),
  "utf8",
);
const waJsonEvent = waStub.parseWebhook(waJson, {
  "content-type": "application/json",
});
assert.equal(waJsonEvent.customerRef, "+61400000002");

// Stub send (no creds)
const stubSend = await waStub.send(OFFICE, "+61400000001", {
  body: "hello",
});
assert.equal(stubSend.ok, false);
assert.equal(stubSend.error, "whatsapp_spike_not_wired");

// Sandbox send with mocked fetch (no live Twilio)
const calls: { url: string; init?: RequestInit }[] = [];
const waLive = new WhatsAppChannelAdapter({
  defaultOfficeId: OFFICE,
  mode: "sandbox",
  provider: "twilio-whatsapp",
  accountSid: "ACtestsid000000000000000000000000",
  authToken: "test-auth-token",
  from: "whatsapp:+14155238886",
  fetchImpl: async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ sid: "SMmock-outbound-1" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  },
});
const liveSend = await waLive.send(OFFICE, "+61400000001", {
  body: "Our hours are 9–5.",
});
assert.equal(liveSend.ok, true);
assert.equal(liveSend.providerMessageId, "SMmock-outbound-1");
assert.equal(calls.length, 1);
assert.match(calls[0]!.url, /Accounts\/ACtestsid/);
const posted = new URLSearchParams(String(calls[0]!.init?.body ?? ""));
assert.equal(posted.get("To"), "whatsapp:+61400000001");
assert.equal(posted.get("From"), "whatsapp:+14155238886");
assert.equal(posted.get("Body"), "Our hours are 9–5.");

// Twilio signature verify (fixture; no network)
const authToken = "twilio-auth-token-fixture";
const webhookUrl = "https://example.ngrok-free.app/v1/webhooks/twilio-whatsapp";
const formParams = Object.fromEntries(waForm.entries());
const twilioSig = signTwilioRequest({
  authToken,
  url: webhookUrl,
  params: formParams,
});
assert.equal(
  verifyTwilioRequest({
    authToken,
    signature: twilioSig,
    url: webhookUrl,
    params: formParams,
  }),
  true,
);
assert.equal(
  verifyTwilioRequest({
    authToken,
    signature: "bogus",
    url: webhookUrl,
    params: formParams,
  }),
  false,
);
assert.equal(
  verifyTwilioRequest({
    authToken,
    signature: twilioSig,
    url: webhookUrl,
    params: formParams,
    timestamp: 1,
    nowSeconds: 10_000,
    maxSkewSeconds: 300,
  }),
  false,
);
assert.equal(isWithinReplayWindow({ timestamp: undefined }), true);
const replay = new ReplayGuard({ ttlSeconds: 60 });
assert.equal(replay.claim(`sig:${twilioSig}`), true);
assert.equal(replay.claim(`sig:${twilioSig}`), false);

// Env helpers
assert.equal(
  hasTwilioWhatsAppCredentials({
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_WHATSAPP_FROM: "whatsapp:+14155238886",
  }),
  true,
);
assert.equal(hasTwilioWhatsAppCredentials({}), false);
assert.equal(resolveWhatsAppMode({}), "stub");
assert.equal(
  resolveWhatsAppMode({
    WHATSAPP_MODE: "sandbox",
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_WHATSAPP_FROM: "whatsapp:+14155238886",
  }),
  "sandbox",
);
assert.equal(
  resolveWhatsAppHireStatus({
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_WHATSAPP_FROM: "whatsapp:+14155238886",
  }),
  "sandbox",
);
assert.equal(
  resolveWhatsAppHireStatus({
    WHATSAPP_MODE: "live",
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_WHATSAPP_FROM: "whatsapp:+14155238886",
  }),
  "connected",
);

console.log("webhook-shape.test.ts ok");
