import {
  InboundEventSchema,
  type InboundEvent,
  type OutboundMessage,
  type SendResult,
} from "@ai-employee/foundation-contracts";
import { headerValue, type ChannelAdapter } from "./adapter.js";

export type WhatsAppProviderSlug = "twilio-whatsapp" | "360dialog" | "meta";

export type WhatsAppAdapterOptions = {
  /** Default office when provider payload omits office mapping. */
  defaultOfficeId?: string;
  /**
   * stub (default) — no network; Hire shows spike/stub.
   * sandbox | live — Twilio Messages API when SID/token/from are set.
   */
  mode?: "stub" | "sandbox" | "live";
  /**
   * BSP slug for /v1/webhooks/:provider.
   * Use twilio-whatsapp (not "twilio") so SMS Twilio adapter stays unambiguous.
   */
  provider?: WhatsAppProviderSlug;
  accountSid?: string;
  authToken?: string;
  /** e.g. whatsapp:+14155238886 */
  from?: string;
  /** Injected for unit tests (no live Twilio). */
  fetchImpl?: typeof fetch;
};

export type TwilioWhatsAppCredentials = {
  accountSid: string;
  authToken: string;
  from: string;
};

/** True when all three Twilio WhatsApp env vars are non-empty. */
export function hasTwilioWhatsAppCredentials(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(
    env.TWILIO_ACCOUNT_SID?.trim() &&
      env.TWILIO_AUTH_TOKEN?.trim() &&
      env.TWILIO_WHATSAPP_FROM?.trim(),
  );
}

export function readTwilioWhatsAppCredentials(
  env: NodeJS.ProcessEnv = process.env,
): TwilioWhatsAppCredentials | undefined {
  const accountSid = env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = env.TWILIO_AUTH_TOKEN?.trim();
  const from = env.TWILIO_WHATSAPP_FROM?.trim();
  if (!accountSid || !authToken || !from) return undefined;
  return { accountSid, authToken, from };
}

/**
 * Resolve mode from env.
 * Credentials unset → always stub. With credentials: live if WHATSAPP_MODE=live,
 * else sandbox unless WHATSAPP_MODE=stub (explicit hold).
 */
export function resolveWhatsAppMode(
  env: NodeJS.ProcessEnv = process.env,
): "stub" | "sandbox" | "live" {
  const creds = hasTwilioWhatsAppCredentials(env);
  const raw = (env.WHATSAPP_MODE ?? "stub").toLowerCase();
  if (!creds) return "stub";
  if (raw === "live") return "live";
  if (raw === "stub") return "stub";
  return "sandbox";
}

export function resolveWhatsAppProvider(
  env: NodeJS.ProcessEnv = process.env,
): WhatsAppProviderSlug {
  const raw = (env.WHATSAPP_PROVIDER ?? "twilio-whatsapp").toLowerCase();
  if (raw === "360dialog" || raw === "meta" || raw === "twilio-whatsapp") {
    return raw;
  }
  return "twilio-whatsapp";
}

/** Hire / connect status from server-side credential check. */
export function resolveWhatsAppHireStatus(
  env: NodeJS.ProcessEnv = process.env,
): "stub" | "sandbox" | "connected" {
  if (!hasTwilioWhatsAppCredentials(env)) return "stub";
  if ((env.WHATSAPP_MODE ?? "").toLowerCase() === "live") return "connected";
  return "sandbox";
}

function stripWhatsAppPrefix(value: string): string {
  return value.replace(/^whatsapp:/i, "").trim();
}

function toWhatsAppAddress(value: string): string {
  const stripped = stripWhatsAppPrefix(value);
  return stripped.startsWith("+") || /^\d+$/.test(stripped)
    ? `whatsapp:${stripped.startsWith("+") ? stripped : `+${stripped}`}`
    : `whatsapp:${stripped}`;
}

function parseBody(
  raw: Buffer,
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const text = raw.toString("utf8");
  const contentType = headerValue(headers, "content-type") ?? "";
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    (!contentType.includes("json") && text.includes("=") && !text.trim().startsWith("{"))
  ) {
    return Object.fromEntries(new URLSearchParams(text).entries());
  }
  const json = JSON.parse(text) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(json)) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === "string" ? v : String(v);
  }
  return out;
}

/**
 * WhatsApp ChannelAdapter — Twilio WhatsApp sandbox/live when credentials set;
 * stub when unset (Hire shows stub; send returns whatsapp_spike_not_wired).
 *
 * Env: WHATSAPP_MODE, WHATSAPP_PROVIDER, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
 * TWILIO_WHATSAPP_FROM. Signature: TWILIO_AUTH_TOKEN via TrustPlane Twilio verify.
 * See docs/whatsapp-bsp-spike.md + docs/local-dev.md.
 */
export class WhatsAppChannelAdapter implements ChannelAdapter {
  id = "whatsapp" as const;
  provider: WhatsAppProviderSlug;
  private mode: "stub" | "sandbox" | "live";
  private accountSid?: string;
  private authToken?: string;
  private from?: string;
  private fetchImpl: typeof fetch;
  private sent: {
    officeId: string;
    to: string;
    message: OutboundMessage;
    id: string;
  }[] = [];

  constructor(private opts: WhatsAppAdapterOptions = {}) {
    this.provider = opts.provider ?? "twilio-whatsapp";
    this.mode = opts.mode ?? "stub";
    this.accountSid = opts.accountSid;
    this.authToken = opts.authToken;
    this.from = opts.from;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private credentialsReady(): boolean {
    return Boolean(this.accountSid && this.authToken && this.from);
  }

  async send(
    officeId: string,
    to: string,
    message: OutboundMessage,
  ): Promise<SendResult> {
    if (this.mode === "stub" || !this.credentialsReady()) {
      return { ok: false, error: "whatsapp_spike_not_wired" };
    }

    if (this.provider !== "twilio-whatsapp") {
      return { ok: false, error: "whatsapp_provider_not_wired" };
    }

    const toAddr = toWhatsAppAddress(to);
    const fromAddr = toWhatsAppAddress(this.from!);
    const url = `https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`;
    const body = new URLSearchParams({
      From: fromAddr,
      To: toAddr,
      Body: message.body,
    });

    try {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.accountSid}:${this.authToken}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // non-JSON error body
      }
      if (!res.ok) {
        return {
          ok: false,
          error: `twilio_send_failed_${res.status}`,
          providerMessageId:
            typeof parsed.sid === "string" ? parsed.sid : undefined,
        };
      }
      const providerMessageId =
        typeof parsed.sid === "string"
          ? parsed.sid
          : `wa-${Date.now()}`;
      this.sent.push({ officeId, to: toAddr, message, id: providerMessageId });
      return { ok: true, providerMessageId };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "twilio_send_error",
      };
    }
  }

  parseWebhook(
    raw: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): InboundEvent {
    const body = parseBody(raw, headers);
    const officeId = String(
      body.OfficeId ?? body.officeId ?? this.opts.defaultOfficeId ?? "",
    );
    const fromRaw = String(body.From ?? body.from ?? "unknown");
    const customerRef = stripWhatsAppPrefix(fromRaw) || "unknown";

    return InboundEventSchema.parse({
      officeId,
      channel: "whatsapp",
      provider: this.provider,
      providerMessageId: String(
        body.MessageSid ?? body.messageSid ?? `wa-${Date.now()}`,
      ),
      customerRef,
      body: String(body.Body ?? body.body ?? ""),
      receivedAt: new Date().toISOString(),
      meta: {
        to: body.To ?? body.to,
        fromRaw,
        mode: this.mode,
        stub: this.mode === "stub" || !this.credentialsReady(),
      },
    });
  }

  drainSent() {
    const items = [...this.sent];
    this.sent = [];
    return items;
  }
}
