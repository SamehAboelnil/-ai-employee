import type {
  InboundEvent,
  OutboundMessage,
  SendResult,
} from "@ai-employee/foundation-contracts";
import type { ChannelAdapter } from "./adapter.js";

/** Portal channel — in-process for vertical slice (REST chat, not webhooks). */
export class PortalChannelAdapter implements ChannelAdapter {
  id = "portal" as const;
  provider = "portal";
  private outbox: { officeId: string; to: string; message: OutboundMessage }[] =
    [];

  async send(
    officeId: string,
    to: string,
    message: OutboundMessage,
  ): Promise<SendResult> {
    this.outbox.push({ officeId, to, message });
    return { ok: true, providerMessageId: `portal-${Date.now()}` };
  }

  parseWebhook(): InboundEvent {
    throw new Error("portal uses REST chat, not webhooks");
  }

  drain() {
    const items = [...this.outbox];
    this.outbox = [];
    return items;
  }
}
