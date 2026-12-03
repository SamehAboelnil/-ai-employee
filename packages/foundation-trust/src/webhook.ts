import { createHmac, timingSafeEqual } from "node:crypto";

export const DEFAULT_WEBHOOK_REPLAY_SKEW_SECONDS = 300;

export type ReplayWindowCheck = {
  /** Unix seconds from provider header. */
  timestamp?: string | number;
  maxSkewSeconds?: number;
  /** Override "now" for tests (unix seconds). */
  nowSeconds?: number;
};

/**
 * Timestamp skew / replay window check.
 * Missing timestamp → true (caller may still use ReplayGuard + messageId dedupe).
 */
export function isWithinReplayWindow(args: ReplayWindowCheck): boolean {
  const { timestamp, maxSkewSeconds = DEFAULT_WEBHOOK_REPLAY_SKEW_SECONDS } =
    args;
  if (timestamp === undefined || timestamp === "") return true;
  const ts =
    typeof timestamp === "number"
      ? timestamp
      : Number.parseInt(String(timestamp), 10);
  if (!Number.isFinite(ts)) return false;
  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  return Math.abs(now - ts) <= maxSkewSeconds;
}

/**
 * Short-TTL in-memory replay guard (signature or message id).
 * Complements durable `(officeId, provider, messageId)` dedupe.
 */
export class ReplayGuard {
  private seen = new Map<string, number>();
  private ttlMs: number;
  private maxEntries: number;

  constructor(opts?: { ttlSeconds?: number; maxEntries?: number }) {
    this.ttlMs = (opts?.ttlSeconds ?? DEFAULT_WEBHOOK_REPLAY_SKEW_SECONDS) * 1000;
    this.maxEntries = opts?.maxEntries ?? 10_000;
  }

  /** True if this is the first claim within the TTL window. */
  claim(key: string, nowMs = Date.now()): boolean {
    this.evict(nowMs);
    const prev = this.seen.get(key);
    if (prev !== undefined && nowMs - prev < this.ttlMs) return false;
    this.seen.set(key, nowMs);
    if (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return true;
  }

  size(): number {
    return this.seen.size;
  }

  clear(): void {
    this.seen.clear();
  }

  private evict(nowMs: number): void {
    for (const [k, at] of this.seen) {
      if (nowMs - at >= this.ttlMs) this.seen.delete(k);
    }
  }
}

/** Process-wide guard for webhook signature / MessageSid replays (M0). */
export const defaultReplayGuard = new ReplayGuard();

export type VerifyWebhookArgs = {
  raw: Buffer;
  signature?: string;
  secret?: string;
  /** Unix seconds from provider header (e.g. X-Webhook-Timestamp). */
  timestamp?: string | number;
  maxSkewSeconds?: number;
  /** Prefix stripped before compare (e.g. "sha256="). */
  signaturePrefix?: string;
  nowSeconds?: number;
};

/**
 * HMAC-SHA256 webhook verify with optional timestamp skew check.
 * Local/dev: accept when no secret configured.
 */
export function verifyWebhookSignature(args: VerifyWebhookArgs): boolean {
  const {
    raw,
    signature,
    secret,
    timestamp,
    maxSkewSeconds = DEFAULT_WEBHOOK_REPLAY_SKEW_SECONDS,
    signaturePrefix = "sha256=",
    nowSeconds,
  } = args;

  if (!secret) return true;
  if (!signature) return false;

  if (
    !isWithinReplayWindow({
      timestamp,
      maxSkewSeconds,
      nowSeconds,
    })
  ) {
    return false;
  }

  const provided = signature.startsWith(signaturePrefix)
    ? signature.slice(signaturePrefix.length)
    : signature;

  const expected = createHmac("sha256", secret).update(raw).digest("hex");

  try {
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Build a signed webhook payload for tests / sandbox inject. */
export function signWebhookBody(
  raw: Buffer | string,
  secret: string,
  opts?: { prefix?: string },
): string {
  const body = typeof raw === "string" ? Buffer.from(raw, "utf8") : raw;
  const digest = createHmac("sha256", secret).update(body).digest("hex");
  return `${opts?.prefix ?? "sha256="}${digest}`;
}

export type VerifyTwilioRequestArgs = {
  authToken: string;
  /** Value of the X-Twilio-Signature header. */
  signature?: string;
  /** Absolute webhook URL Twilio POSTed to (scheme + host + path + query). */
  url: string;
  /** Form fields (or JSON body keys as strings) included in the signature. */
  params: Record<string, string>;
  /**
   * Optional unix seconds (X-Twilio-Timestamp or custom). When present,
   * enforce the same replay skew as HMAC webhooks.
   */
  timestamp?: string | number;
  maxSkewSeconds?: number;
  nowSeconds?: number;
};

/**
 * Twilio request validation (HMAC-SHA1 over URL + sorted POST params, Base64).
 * See https://www.twilio.com/docs/usage/security#validating-requests
 * Local/dev: callers should skip when TWILIO_AUTH_TOKEN is unset.
 */
export function verifyTwilioRequest(args: VerifyTwilioRequestArgs): boolean {
  if (!args.signature) return false;
  if (
    !isWithinReplayWindow({
      timestamp: args.timestamp,
      maxSkewSeconds:
        args.maxSkewSeconds ?? DEFAULT_WEBHOOK_REPLAY_SKEW_SECONDS,
      nowSeconds: args.nowSeconds,
    })
  ) {
    return false;
  }
  const expected = signTwilioRequest({
    authToken: args.authToken,
    url: args.url,
    params: args.params,
  });
  try {
    const a = Buffer.from(args.signature, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Build an X-Twilio-Signature value for fixtures / local inject. */
export function signTwilioRequest(args: {
  authToken: string;
  url: string;
  params: Record<string, string>;
}): string {
  const data = Object.keys(args.params)
    .sort()
    .reduce((acc, key) => acc + key + args.params[key], args.url);
  return createHmac("sha1", args.authToken)
    .update(Buffer.from(data, "utf-8"))
    .digest("base64");
}

/** True when this webhook provider should use Twilio signature validation. */
export function isTwilioSignatureProvider(provider: string): boolean {
  const p = provider.toLowerCase();
  return (
    p === "twilio" ||
    p === "twilio-whatsapp" ||
    p === "whatsapp" ||
    p === "sms"
  );
}
