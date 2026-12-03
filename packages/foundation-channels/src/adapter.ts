import type {
  ChannelType,
  InboundEvent,
  OutboundMessage,
  SendResult,
} from "@ai-employee/foundation-contracts";

export interface ChannelAdapter {
  id: ChannelType;
  send(
    officeId: string,
    to: string,
    message: OutboundMessage,
  ): Promise<SendResult>;
  parseWebhook?(raw: Buffer, headers: Record<string, string | string[] | undefined>): InboundEvent;
}
