/**
 * Lightweight shape check — SMS/email/WhatsApp webhook parse + HMAC / Twilio verify.
 * No live Twilio / Mailpit network calls (SMTP mocked).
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
  hasTwilioSmsCredentials,
  hasTwilioWhatsAppCredentials,
  resolveEmailHireStatus,
  resolveEmailMode,
  resolveSmsHireStatus,
  resolveSmsMode,
  resolveWhatsAppHireStatus,
  resolveWhatsAppMode,
} from "../dist/index.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";

// --- SMS: JSON + form fixtures ---
const smsStub = new SmsChannelAdapter({
  defaultOfficeId: OFFICE,
  mode: "stub",
});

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

const smsEvent = smsStub.parseWebhook(smsBody, {
  "content-type": "application/json",
});
assert.equal(smsEvent.channel, "sms");
assert.equal(smsEvent.provider, "twilio");
assert.equal(smsEvent.providerMessageId, "SM123");
assert.equal(smsEvent.customerRef, "+61400000000");

const smsForm = new URLSearchParams({
  MessageSid: "SMsms-form-1",
  From: "+61400000010",
  To: "+61411111111",
  Body: "Hours?",
  OfficeId: OFFICE,
});
const smsFormEvent = smsStub.parseWebhook(
  Buffer.from(smsForm.toString(), "utf8"),
  { "content-type": "application/x-www-form-urlencoded" },
);
assert.equal(smsFormEvent.providerMessageId, "SMsms-form-1");
assert.equal(smsFormEvent.customerRef, "+61400000010");

const smsStubSend = await smsStub.send(OFFICE, "+61400000000", {
  body: "stub reply",
});
assert.equal(smsStubSend.ok, true);
assert.match(String(smsStubSend.providerMessageId), /^sms-stub-/);

// Sandbox send with mocked fetch (no live Twilio)
const smsCalls: { url: string; init?: RequestInit }[] = [];
const smsLive = new SmsChannelAdapter({
  defaultOfficeId: OFFICE,
  mode: "sandbox",
  accountSid: "ACtestsid000000000000000000000000",
  authToken: "test-auth-token",
  from: "+61411111111",
  fetchImpl: async (url, init) => {
    smsCalls.push({ url: String(url), init });
    return new Response(JSON.stringify({ sid: "SMmock-sms-out-1" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  },
});
const smsLiveSend = await smsLive.send(OFFICE, "61400000001", {
  body: "Our hours are 9–5.",
});
assert.equal(smsLiveSend.ok, true);
assert.equal(smsLiveSend.providerMessageId, "SMmock-sms-out-1");
assert.equal(smsCalls.length, 1);
const smsPosted = new URLSearchParams(String(smsCalls[0]!.init?.body ?? ""));
assert.equal(smsPosted.get("To"), "+61400000001");
assert.equal(smsPosted.get("From"), "+61411111111");

// Twilio signature for SMS webhook (TrustPlane)
const authToken = "twilio-auth-token-fixture";
const smsWebhookUrl = "https://example.ngrok-free.app/v1/webhooks/twilio";
const smsFormParams = Object.fromEntries(smsForm.entries());
const smsTwilioSig = signTwilioRequest({
  authToken,
  url: smsWebhookUrl,
  params: smsFormParams,
});
assert.equal(
  verifyTwilioRequest({
    authToken,
    signature: smsTwilioSig,
    url: smsWebhookUrl,
    params: smsFormParams,
  }),
  true,
);
assert.equal(
  verifyTwilioRequest({
    authToken,
    signature: smsTwilioSig,
    url: smsWebhookUrl,
    params: smsFormParams,
    timestamp: 1,
    nowSeconds: 10_000,
    maxSkewSeconds: 300,
  }),
  false,
);

// --- Email: Postmark + SES-shaped fixtures ---
const emailStub = new EmailChannelAdapter({
  defaultOfficeId: OFFICE,
  mode: "stub",
  provider: "postmark",
});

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
const emailEvent = emailStub.parseWebhook(emailBody, {
  "content-type": "application/json",
});
assert.equal(emailEvent.channel, "email");
assert.equal(emailEvent.provider, "postmark");
assert.equal(emailEvent.providerMessageId, "pm-1");
assert.match(emailEvent.body, /Subject: Hours/);
assert.match(emailEvent.body, /office hours/);

const sesShaped = Buffer.from(
  JSON.stringify({
    mail: {
      messageId: "ses-msg-1",
      commonHeaders: {
        from: ["guest@example.com"],
        to: ["alex@northside.example"],
        subject: "SES hours",
      },
    },
    content: "What are your office hours?",
    OfficeId: OFFICE,
  }),
  "utf8",
);
const sesAdapter = new EmailChannelAdapter({
  defaultOfficeId: OFFICE,
  mode: "stub",
  provider: "ses",
});
const sesEvent = sesAdapter.parseWebhook(sesShaped, {
  "content-type": "application/json",
});
assert.equal(sesEvent.provider, "ses");
assert.equal(sesEvent.providerMessageId, "ses-msg-1");
assert.equal(sesEvent.customerRef, "guest@example.com");

const emailStubSend = await emailStub.send(OFFICE, "maya@example.com", {
  body: "stub email",
});
assert.equal(emailStubSend.ok, true);

// SMTP outbound with mocked sender (no live Mailpit)
const smtpCalls: unknown[] = [];
const emailSmtp = new EmailChannelAdapter({
  defaultOfficeId: OFFICE,
  mode: "smtp",
  provider: "smtp",
  fromAddress: "alex@northside.example",
  smtpHost: "127.0.0.1",
  smtpPort: 1025,
  smtpSend: async (args) => {
    smtpCalls.push(args);
    return { messageId: "<mock@ai-employee.local>" };
  },
});
const smtpSend = await emailSmtp.send(OFFICE, "maya@example.com", {
  body: "Our hours are 9–5.",
  meta: { subject: "Re: Hours" },
});
assert.equal(smtpSend.ok, true);
assert.equal(smtpSend.providerMessageId, "<mock@ai-employee.local>");
assert.equal(smtpCalls.length, 1);

const postmarkLater = new EmailChannelAdapter({
  defaultOfficeId: OFFICE,
  mode: "postmark",
  provider: "postmark",
  postmarkServerToken: "tok",
});
const pmSend = await postmarkLater.send(OFFICE, "a@b.c", { body: "x" });
assert.equal(pmSend.ok, false);
assert.equal(pmSend.error, "postmark_send_not_wired");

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

const emailSig = signWebhookBody(emailBody, secret);
assert.equal(
  verifyWebhookSignature({ raw: emailBody, signature: emailSig, secret }),
  true,
);
const replay = new ReplayGuard({ ttlSeconds: 60 });
assert.equal(replay.claim(`sig:${emailSig}`), true);
assert.equal(replay.claim(`sig:${emailSig}`), false);
assert.equal(isWithinReplayWindow({ timestamp: undefined }), true);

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

const stubSend = await waStub.send(OFFICE, "+61400000001", {
  body: "hello",
});
assert.equal(stubSend.ok, false);
assert.equal(stubSend.error, "whatsapp_spike_not_wired");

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

// Env helpers — SMS / email / WhatsApp hire statuses
assert.equal(hasTwilioSmsCredentials({}), false);
assert.equal(
  hasTwilioSmsCredentials({
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_SMS_FROM: "+61400000000",
  }),
  true,
);
assert.equal(resolveSmsMode({}), "stub");
assert.equal(
  resolveSmsMode({
    SMS_MODE: "sandbox",
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_SMS_FROM: "+61400000000",
  }),
  "sandbox",
);
assert.equal(
  resolveSmsHireStatus({
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_FROM: "+61400000000",
  }),
  "sandbox",
);
assert.equal(
  resolveSmsHireStatus({
    SMS_MODE: "live",
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_SMS_FROM: "+61400000000",
  }),
  "connected",
);

assert.equal(resolveEmailMode({}), "stub");
assert.equal(resolveEmailMode({ EMAIL_MODE: "smtp" }), "smtp");
assert.equal(resolveEmailHireStatus({ EMAIL_MODE: "smtp" }), "mailpit");
assert.equal(
  resolveEmailHireStatus({
    EMAIL_MODE: "postmark",
    POSTMARK_SERVER_TOKEN: "tok",
  }),
  "connected",
);
assert.equal(resolveEmailHireStatus({}), "stub");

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
