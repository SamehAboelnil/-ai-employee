import {
  InboundEventSchema,
  type InboundEvent,
  type OutboundMessage,
  type SendResult,
} from "@ai-employee/foundation-contracts";
import { headerValue, type ChannelAdapter } from "./adapter.js";
import { sendSmtp } from "./smtp.js";

export type EmailProviderSlug = "postmark" | "ses" | "smtp";

export type EmailAdapterOptions = {
  defaultOfficeId: string;
  /** From address used for outbound. */
  fromAddress?: string;
  /**
   * stub — record only (Hire stub).
   * smtp — local Mailpit / plain SMTP.
   * postmark | ses — shaped for later; send fails until wired.
   */
  mode?: "stub" | "smtp" | "postmark" | "ses";
  provider?: EmailProviderSlug;
  smtpHost?: string;
  smtpPort?: number;
  /** Postmark server token (env shape for later). */
  postmarkServerToken?: string;
  /** SES region (env shape for later). */
  sesRegion?: string;
  /** Inject SMTP for tests. */
  smtpSend?: typeof sendSmtp;
};

export type EmailSmtpConfig = {
  host: string;
  port: number;
  from: string;
};

/** True when SMTP is usable (explicit host or EMAIL_MODE=smtp → Mailpit default). */
export function hasSmtpConfig(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.SMTP_HOST?.trim() || env.EMAIL_SMTP_HOST?.trim()) return true;
  return (env.EMAIL_MODE ?? "").toLowerCase() === "smtp";
}

export function readSmtpConfig(
  env: NodeJS.ProcessEnv = process.env,
): EmailSmtpConfig | undefined {
  const mode = (env.EMAIL_MODE ?? "stub").toLowerCase();
  const hostRaw = (env.SMTP_HOST ?? env.EMAIL_SMTP_HOST)?.trim();
  // EMAIL_MODE=smtp → default Mailpit loopback when host omitted.
  const host =
    hostRaw || (mode === "smtp" ? "127.0.0.1" : undefined);
  if (!host) return undefined;
  const portRaw = (env.SMTP_PORT ?? env.EMAIL_SMTP_PORT ?? "1025").trim();
  const port = Number.parseInt(portRaw, 10);
  const from = (
    env.EMAIL_FROM ??
    env.SMTP_FROM ??
    "alex@northside.example"
  ).trim();
  return {
    host,
    port: Number.isFinite(port) ? port : 1025,
    from,
  };
}

export function hasPostmarkCredentials(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(env.POSTMARK_SERVER_TOKEN?.trim());
}

export function hasSesCredentials(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(
    env.SES_FROM?.trim() ||
      env.AWS_SES_FROM?.trim() ||
      (env.EMAIL_MODE ?? "").toLowerCase() === "ses",
  );
}

/**
 * Webhook provider slug for /v1/webhooks/:provider.
 * Keep postmark/ses for inbound even when EMAIL_MODE=smtp (Mailpit outbound).
 */
export function resolveEmailProvider(
  env: NodeJS.ProcessEnv = process.env,
): EmailProviderSlug {
  const raw = (env.EMAIL_PROVIDER ?? "").toLowerCase();
  if (raw === "ses" || raw === "postmark") return raw;
  if (raw === "smtp") return "postmark";
  const mode = (env.EMAIL_MODE ?? "stub").toLowerCase();
  if (mode === "ses") return "ses";
  return "postmark";
}

/**
 * Resolve outbound mode.
 * Default stub. EMAIL_MODE=smtp (or SMTP_HOST set with mode unset/smtp) → smtp.
 * postmark/ses modes reserved for later API wiring.
 */
export function resolveEmailMode(
  env: NodeJS.ProcessEnv = process.env,
): "stub" | "smtp" | "postmark" | "ses" {
  const raw = (env.EMAIL_MODE ?? "stub").toLowerCase();
  if (raw === "postmark") return "postmark";
  if (raw === "ses") return "ses";
  if (raw === "smtp") return "smtp";
  if (raw === "stub") {
    // Explicit stub wins even if SMTP_HOST is set in Compose defaults.
    return "stub";
  }
  if (hasSmtpConfig(env)) return "smtp";
  return "stub";
}

/** Hire / connect status from server-side config check. */
export function resolveEmailHireStatus(
  env: NodeJS.ProcessEnv = process.env,
): "stub" | "mailpit" | "connected" {
  const mode = resolveEmailMode(env);
  if (mode === "postmark" && hasPostmarkCredentials(env)) return "connected";
  if (mode === "ses" && hasSesCredentials(env)) return "connected";
  if (mode === "smtp" && hasSmtpConfig(env)) return "mailpit";
  if (mode === "smtp") return "mailpit";
  return "stub";
}

function parseInboundPayload(
  raw: Buffer,
  headers: Record<string, string | string[] | undefined>,
): Record<string, unknown> {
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
  return JSON.parse(text) as Record<string, unknown>;
}

/**
 * Email ChannelAdapter — inbound Postmark/SES-shaped webhook parse;
 * outbound via SMTP (Mailpit) locally; Postmark/SES env shaped for later.
 *
 * Env: EMAIL_MODE, EMAIL_PROVIDER, EMAIL_FROM, SMTP_HOST, SMTP_PORT,
 * POSTMARK_SERVER_TOKEN, POSTMARK_WEBHOOK_SECRET, SES_FROM / AWS_SES_FROM.
 * See docs/local-dev.md.
 */
export class EmailChannelAdapter implements ChannelAdapter {
  id = "email" as const;
  provider: EmailProviderSlug;
  private mode: "stub" | "smtp" | "postmark" | "ses";
  private fromAddress: string;
  private smtpHost?: string;
  private smtpPort: number;
  private postmarkServerToken?: string;
  private sesRegion?: string;
  private smtpSend: typeof sendSmtp;
  private sent: {
    officeId: string;
    to: string;
    message: OutboundMessage;
    id: string;
  }[] = [];

  constructor(private opts: EmailAdapterOptions) {
    this.mode = opts.mode ?? "stub";
    this.provider = opts.provider ?? "postmark";
    this.fromAddress = opts.fromAddress ?? "alex@northside.example";
    this.smtpHost = opts.smtpHost;
    this.smtpPort = opts.smtpPort ?? 1025;
    this.postmarkServerToken = opts.postmarkServerToken;
    this.sesRegion = opts.sesRegion;
    this.smtpSend = opts.smtpSend ?? sendSmtp;
  }

  async send(
    officeId: string,
    to: string,
    message: OutboundMessage,
  ): Promise<SendResult> {
    if (this.mode === "stub") {
      const providerMessageId = `email-stub-${Date.now()}`;
      this.sent.push({ officeId, to, message, id: providerMessageId });
      return { ok: true, providerMessageId };
    }

    if (this.mode === "smtp") {
      if (!this.smtpHost) {
        return { ok: false, error: "smtp_not_configured" };
      }
      const subject =
        typeof message.meta?.subject === "string"
          ? message.meta.subject
          : "Message from Alex";
      try {
        const { messageId } = await this.smtpSend({
          host: this.smtpHost,
          port: this.smtpPort,
          from: this.fromAddress,
          to,
          subject,
          text: message.body,
        });
        this.sent.push({ officeId, to, message, id: messageId });
        return { ok: true, providerMessageId: messageId };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "smtp_send_error",
        };
      }
    }

    if (this.mode === "postmark") {
      if (!this.postmarkServerToken) {
        return { ok: false, error: "postmark_not_configured" };
      }
      return { ok: false, error: "postmark_send_not_wired" };
    }

    if (this.mode === "ses") {
      if (!this.sesRegion && !this.fromAddress) {
        return { ok: false, error: "ses_not_configured" };
      }
      return { ok: false, error: "ses_send_not_wired" };
    }

    return { ok: false, error: "live_email_not_configured" };
  }

  parseWebhook(
    raw: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): InboundEvent {
    const payload = parseInboundPayload(raw, headers);
    const officeId = String(
      payload.OfficeId ?? payload.officeId ?? this.opts.defaultOfficeId,
    );

    // Postmark inbound: TextBody / HtmlBody / Subject / From / To / MessageID
    // SES SNS-shaped (simplified): mail.commonHeaders + content, or flat fields
    const mail =
      payload.mail && typeof payload.mail === "object"
        ? (payload.mail as Record<string, unknown>)
        : undefined;
    const commonHeaders =
      mail?.commonHeaders && typeof mail.commonHeaders === "object"
        ? (mail.commonHeaders as Record<string, unknown>)
        : undefined;

    const textBody = String(
      payload.TextBody ??
        payload.text ??
        payload.Body ??
        payload.body ??
        payload.content ??
        "",
    );
    const subject =
      payload.Subject ??
      payload.subject ??
      commonHeaders?.subject ??
      undefined;
    const composed =
      subject && textBody
        ? `Subject: ${String(subject)}\n\n${textBody}`
        : textBody || (subject ? `Subject: ${String(subject)}` : "");

    const fromRaw =
      payload.From ?? payload.from ?? commonHeaders?.from ?? undefined;
    const from = String(
      (Array.isArray(fromRaw) ? fromRaw[0] : fromRaw) ?? "unknown@example.com",
    );

    const to =
      payload.To ??
      payload.to ??
      commonHeaders?.to ??
      undefined;

    const messageId = String(
      payload.MessageID ??
        payload.MessageId ??
        payload.messageId ??
        (mail && typeof mail.messageId === "string" ? mail.messageId : undefined) ??
        `email-${Date.now()}`,
    );

    return InboundEventSchema.parse({
      officeId,
      channel: "email",
      provider: this.provider,
      providerMessageId: messageId,
      customerRef: from,
      body: composed,
      receivedAt: new Date().toISOString(),
      meta: {
        to,
        subject,
        fromAddress: this.fromAddress,
        mode: this.mode,
        stub: this.mode === "stub",
      },
    });
  }

  drainSent() {
    const items = [...this.sent];
    this.sent = [];
    return items;
  }
}
