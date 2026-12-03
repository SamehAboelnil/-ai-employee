import {
  InboundEventSchema,
  type InboundEvent,
  type OutboundMessage,
  type SendResult,
} from "@ai-employee/foundation-contracts";
import { headerValue, type ChannelAdapter } from "./adapter.js";

export type SmsAdapterOptions = {
  /** Default office when provider payload omits office mapping. */
  defaultOfficeId: string;
  /**
   * stub (default) — no network; Hire shows stub.
   * sandbox | live — Twilio Messages API when SID/token/from are set.
   */
  mode?: "stub" | "sandbox" | "live";
  accountSid?: string;
  authToken?: string;
  /** E.164 e.g. +61400000000 */
  from?: string;
  /** Injected for unit tests (no live Twilio). */
  fetchImpl?: typeof fetch;
};

export type TwilioSmsCredentials = {
  accountSid: string;
  authToken: string;
  from: string;
};

/** True when Twilio SMS send env vars are non-empty. */
export function hasTwilioSmsCredentials(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(
    env.TWILIO_ACCOUNT_SID?.trim() &&
      env.TWILIO_AUTH_TOKEN?.trim() &&
      (env.TWILIO_SMS_FROM?.trim() || env.TWILIO_FROM?.trim()),
  );
}

export function readTwilioSmsCredentials(
  env: NodeJS.ProcessEnv = process.env,
): TwilioSmsCredentials | undefined {
  const accountSid = env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = env.TWILIO_AUTH_TOKEN?.trim();
  const from = (env.TWILIO_SMS_FROM ?? env.TWILIO_FROM)?.trim();
  if (!accountSid || !authToken || !from) return undefined;
  return { accountSid, authToken, from };
}

/**
 * Resolve mode from env.
 * Credentials unset → always stub. With credentials: live if SMS_MODE=live,
 * else sandbox unless SMS_MODE=stub (explicit hold).
 */
export function resolveSmsMode(
  env: NodeJS.ProcessEnv = process.env,
): "stub" | "sandbox" | "live" {
  const creds = hasTwilioSmsCredentials(env);
  const raw = (env.SMS_MODE ?? "stub").toLowerCase();
  if (!creds) return "stub";
  if (raw === "live") return "live";
  if (raw === "stub") return "stub";
  return "sandbox";
}

/** Hire / connect status from server-side credential check. */
export function resolveSmsHireStatus(
  env: NodeJS.ProcessEnv = process.env,
): "stub" | "sandbox" | "connected" {
  if (!hasTwilioSmsCredentials(env)) return "stub";
  if ((env.SMS_MODE ?? "").toLowerCase() === "live") return "connected";
  return "sandbox";
}

function normalizeE164(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("+")) return trimmed;
  if (/^\d+$/.test(trimmed)) return `+${trimmed}`;
  return trimmed;
}

function parseBody(
  raw: Buffer,
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const text = raw.toString("utf8");
  const contentType = headerValue(headers, "content-type") ?? "";
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    (!contentType.includes("json") &&
      text.includes("=") &&
      !text.trim().startsWith("{"))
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
 * SMS ChannelAdapter — Twilio sandbox/live when credentials set;
 * stub when unset (Hire shows stub; send records a stub id).
 *
 * Env: SMS_MODE, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SMS_FROM
 * (or TWILIO_FROM). Signature: TWILIO_AUTH_TOKEN via TrustPlane Twilio verify.
 * See docs/local-dev.md.
 */
export class SmsChannelAdapter implements ChannelAdapter {
  id = "sms" as const;
  provider = "twilio";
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

  constructor(private opts: SmsAdapterOptions) {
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
      const providerMessageId = `sms-stub-${Date.now()}`;
      this.sent.push({ officeId, to, message, id: providerMessageId });
      return { ok: true, providerMessageId };
    }

    const toAddr = normalizeE164(to);
    const fromAddr = normalizeE164(this.from!);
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
          error: `twilio_sms_send_failed_${res.status}`,
          providerMessageId:
            typeof parsed.sid === "string" ? parsed.sid : undefined,
        };
      }
      const providerMessageId =
        typeof parsed.sid === "string" ? parsed.sid : `sms-${Date.now()}`;
      this.sent.push({ officeId, to: toAddr, message, id: providerMessageId });
      return { ok: true, providerMessageId };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "twilio_sms_send_error",
      };
    }
  }

  parseWebhook(
    raw: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): InboundEvent {
    const body = parseBody(raw, headers);
    const officeId = String(
      body.OfficeId ?? body.officeId ?? this.opts.defaultOfficeId,
    );

    return InboundEventSchema.parse({
      officeId,
      channel: "sms",
      provider: this.provider,
      providerMessageId: String(
        body.MessageSid ?? body.messageSid ?? `sms-${Date.now()}`,
      ),
      customerRef: String(body.From ?? body.from ?? "unknown"),
      body: String(body.Body ?? body.body ?? ""),
      receivedAt: new Date().toISOString(),
      meta: {
        to: body.To ?? body.to,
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
