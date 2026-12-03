import { createHmac, timingSafeEqual } from "node:crypto";

export type VerifyWebhookArgs = {
  raw: Buffer;
  signature?: string;
  secret?: string;
  /** Unix seconds from provider header (e.g. X-Twilio-Timestamp / X-Signature-Timestamp). */
  timestamp?: string | number;
  maxSkewSeconds?: number;
  /** Prefix stripped before compare (e.g. "sha256="). */
  signaturePrefix?: string;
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
    maxSkewSeconds = 300,
    signaturePrefix = "sha256=",
  } = args;

  if (!secret) return true;
  if (!signature) return false;

  if (timestamp !== undefined && timestamp !== "") {
    const ts =
      typeof timestamp === "number" ? timestamp : Number.parseInt(String(timestamp), 10);
    if (!Number.isFinite(ts)) return false;
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - ts) > maxSkewSeconds) return false;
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
};

/**
 * Twilio request validation (HMAC-SHA1 over URL + sorted POST params, Base64).
 * See https://www.twilio.com/docs/usage/security#validating-requests
 * Local/dev: callers should skip when TWILIO_AUTH_TOKEN is unset.
 */
export function verifyTwilioRequest(args: VerifyTwilioRequestArgs): boolean {
  if (!args.signature) return false;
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
