/**
 * Lightweight shape check — SMS/email webhook parse + HMAC verify.
 */
import assert from "node:assert/strict";
import { signWebhookBody, verifyWebhookSignature } from "@ai-employee/foundation-trust";
import { EmailChannelAdapter, SmsChannelAdapter } from "../dist/index.js";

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

console.log("webhook-shape.test.ts ok");
