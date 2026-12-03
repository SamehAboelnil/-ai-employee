import type { InboundEvent, OutboundMessage, SendResult } from "@ai-employee/foundation-contracts";
import type { ChannelAdapter } from "./adapter.js";

export type WhatsAppProviderSlug = "twilio-whatsapp" | "360dialog" | "meta";

export type WhatsAppAdapterOptions = {
  /** Default office when provider payload omits office mapping. */
  defaultOfficeId?: string;
  /**
   * stub (default) — no network; Hire shows spike/stub.
   * sandbox | live — reserved for Twilio (or alt BSP) once credentials exist.
   * Not wired yet: send still returns whatsapp_spike_not_wired.
   */
  mode?: "stub" | "sandbox" | "live";
  /**
   * Intended BSP slug for /v1/webhooks/:provider.
   * Use twilio-whatsapp (not "twilio") so SMS Twilio adapter stays unambiguous.
   */
  provider?: WhatsAppProviderSlug;
};

/**
 * WhatsApp spike stub — parallel M0 research; exit valid without live WA.
 *
 * Recommended first path: Twilio WhatsApp (sandbox same day; production ~verification-bound).
 * Runner-up: 360dialog. See docs/whatsapp-bsp-spike.md.
 *
 * Env (placeholders in .env.example — unset means stub, not live):
 *   WHATSAPP_MODE, WHATSAPP_PROVIDER, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
 *   TWILIO_WHATSAPP_FROM, TWILIO_WEBHOOK_SECRET / WEBHOOK_SECRET
 */
export class WhatsAppChannelAdapter implements ChannelAdapter {
  id = "whatsapp" as const;
  provider: WhatsAppProviderSlug;
  private mode: "stub" | "sandbox" | "live";

  constructor(private opts: WhatsAppAdapterOptions = {}) {
    this.provider = opts.provider ?? "twilio-whatsapp";
    this.mode = opts.mode ?? "stub";
  }

  async send(
    _officeId: string,
    _to: string,
    _message: OutboundMessage,
  ): Promise<SendResult> {
    // Credentials alone must never imply live WA — mode must leave stub first.
    if (this.mode === "stub") {
      return { ok: false, error: "whatsapp_spike_not_wired" };
    }
    return { ok: false, error: "whatsapp_credentials_or_send_not_configured" };
  }

  parseWebhook(
    _raw: Buffer,
    _headers: Record<string, string | string[] | undefined>,
  ): InboundEvent {
    throw new Error(
      `whatsapp spike — parse not implemented (mode=${this.mode}; provider=${this.provider})`,
    );
  }
}
