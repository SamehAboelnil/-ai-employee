import type { InboundEvent, OutboundMessage, SendResult } from "@ai-employee/foundation-contracts";
import type { ChannelAdapter } from "./adapter.js";

/**
 * WhatsApp spike stub — Meta Cloud API shape reserved.
 * M0 exit valid without live WA (SMS + email + portal).
 */
export class WhatsAppChannelAdapter implements ChannelAdapter {
  id = "whatsapp" as const;
  provider = "meta";

  async send(
    _officeId: string,
    _to: string,
    _message: OutboundMessage,
  ): Promise<SendResult> {
    return { ok: false, error: "whatsapp_spike_not_wired" };
  }

  parseWebhook(_raw: Buffer): InboundEvent {
    throw new Error("whatsapp spike — parse not implemented");
  }
}
