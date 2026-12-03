import type {
  ChannelType,
  InboundEvent,
  OutboundMessage,
  SendResult,
} from "@ai-employee/foundation-contracts";

/**
 * ChannelAdapter — one per transport (portal / sms / email / whatsapp).
 * Adapters own send + webhook parse; agent loop stays elsewhere.
 */
export interface ChannelAdapter {
  id: ChannelType;
  /** Provider slug used in dedupe keys and /v1/webhooks/:provider */
  provider: string;
  send(
    officeId: string,
    to: string,
    message: OutboundMessage,
  ): Promise<SendResult>;
  /**
   * Parse + validate inbound provider payload into InboundEvent.
   * Throws on malformed body. Signature checks belong in TrustPlane middleware.
   */
  parseWebhook?(
    raw: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): InboundEvent | Promise<InboundEvent>;
}

export type ChannelRegistry = Partial<Record<ChannelType, ChannelAdapter>>;

export function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  if (!key) return undefined;
  const v = headers[key];
  return Array.isArray(v) ? v[0] : v;
}
