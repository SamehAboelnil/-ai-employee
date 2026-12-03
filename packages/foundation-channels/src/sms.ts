import { InboundEventSchema, type InboundEvent, type OutboundMessage, type SendResult } from "@ai-employee/foundation-contracts";
import { headerValue, type ChannelAdapter } from "./adapter.js";

export type SmsAdapterOptions = {
  /** Default office when provider payload omits office mapping. */
  defaultOfficeId: string;
  /** Stub mode logs instead of calling CPaaS. */
  stub?: boolean;
};

/**
 * SMS ChannelAdapter — Twilio-shaped stub.
 * Webhook body (JSON sandbox):
 * `{ "MessageSid", "From", "To", "Body", "OfficeId?" }`
 * Headers: `X-Twilio-Signature` (or `X-Signature`) + optional `X-Twilio-Timestamp`.
 */
export class SmsChannelAdapter implements ChannelAdapter {
  id = "sms" as const;
  provider = "twilio";
  private sent: { officeId: string; to: string; message: OutboundMessage; id: string }[] =
    [];

  constructor(private opts: SmsAdapterOptions) {}

  async send(
    officeId: string,
    to: string,
    message: OutboundMessage,
  ): Promise<SendResult> {
    const providerMessageId = `sms-stub-${Date.now()}`;
    this.sent.push({ officeId, to, message, id: providerMessageId });
    if (this.opts.stub !== false) {
      return { ok: true, providerMessageId };
    }
    return {
      ok: false,
      error: "live_sms_not_configured",
      providerMessageId,
    };
  }

  parseWebhook(
    raw: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): InboundEvent {
    const text = raw.toString("utf8");
    let body: Record<string, unknown>;
    const contentType = headerValue(headers, "content-type") ?? "";

    if (contentType.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(text);
      body = Object.fromEntries(params.entries());
    } else {
      body = JSON.parse(text) as Record<string, unknown>;
    }

    const officeId =
      String(body.OfficeId ?? body.officeId ?? this.opts.defaultOfficeId);
    const event = InboundEventSchema.parse({
      officeId,
      channel: "sms",
      provider: this.provider,
      providerMessageId: String(body.MessageSid ?? body.messageSid ?? `sms-${Date.now()}`),
      customerRef: String(body.From ?? body.from ?? "unknown"),
      body: String(body.Body ?? body.body ?? ""),
      receivedAt: new Date().toISOString(),
      meta: {
        to: body.To ?? body.to,
        stub: true,
      },
    });
    return event;
  }

  drainSent() {
    const items = [...this.sent];
    this.sent = [];
    return items;
  }
}
