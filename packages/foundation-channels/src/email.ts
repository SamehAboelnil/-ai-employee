import { InboundEventSchema, type InboundEvent, type OutboundMessage, type SendResult } from "@ai-employee/foundation-contracts";
import { headerValue, type ChannelAdapter } from "./adapter.js";

export type EmailAdapterOptions = {
  defaultOfficeId: string;
  /** From address used in stub outbound. */
  fromAddress?: string;
  stub?: boolean;
};

/**
 * Email ChannelAdapter — Postmark/SES-shaped stub.
 * Webhook JSON:
 * `{ "MessageID", "From", "To", "Subject", "TextBody", "OfficeId?" }`
 * Headers: `X-Webhook-Signature` + optional `X-Webhook-Timestamp`.
 */
export class EmailChannelAdapter implements ChannelAdapter {
  id = "email" as const;
  provider = "postmark";
  private sent: { officeId: string; to: string; message: OutboundMessage; id: string }[] =
    [];

  constructor(private opts: EmailAdapterOptions) {}

  async send(
    officeId: string,
    to: string,
    message: OutboundMessage,
  ): Promise<SendResult> {
    const providerMessageId = `email-stub-${Date.now()}`;
    this.sent.push({ officeId, to, message, id: providerMessageId });
    if (this.opts.stub !== false) {
      return { ok: true, providerMessageId };
    }
    return {
      ok: false,
      error: "live_email_not_configured",
      providerMessageId,
    };
  }

  parseWebhook(
    raw: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): InboundEvent {
    void headers;
    const payload = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
    const officeId = String(
      payload.OfficeId ?? payload.officeId ?? this.opts.defaultOfficeId,
    );
    const textBody = String(
      payload.TextBody ?? payload.text ?? payload.Body ?? payload.body ?? "",
    );
    const subject = payload.Subject ?? payload.subject;
    const composed =
      subject && textBody ? `Subject: ${String(subject)}\n\n${textBody}` : textBody;

    return InboundEventSchema.parse({
      officeId,
      channel: "email",
      provider: this.provider,
      providerMessageId: String(
        payload.MessageID ?? payload.MessageId ?? payload.messageId ?? `email-${Date.now()}`,
      ),
      customerRef: String(payload.From ?? payload.from ?? "unknown@example.com"),
      body: composed,
      receivedAt: new Date().toISOString(),
      meta: {
        to: payload.To ?? payload.to,
        subject,
        fromAddress: this.opts.fromAddress ?? "alex@northside.example",
        stub: true,
      },
    });
  }

  drainSent() {
    const items = [...this.sent];
    this.sent = [];
    return items;
  }
}
