/** Secret-ish tokens that must never reach LLM prompts or logs. */
const SECRETISH =
  /\b((?:api[_-]?key|secret|password|passwd|token|authorization)\s*[:=]\s*\S+|bearer\s+[a-z0-9._\-+=\/]+|sk-[a-z0-9]{16,}|AKIA[0-9A-Z]{16})\b/gi;

/** Rough PII patterns for AU-leaning M0 redaction (not a full DLP engine). */
const EMAIL =
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
/**
 * AU mobiles / landlines and E.164 (+cc…) numbers.
 * Requires `+` or AU leading `0` so UUID / MessageSid digit runs stay intact.
 */
const PHONE =
  /(?<!\w)(?:\+61(?:[\s-]?\d){9}|\+[1-9]\d{9,14}|0[2-478](?:[\s-]?\d){8})(?!\w)/g;
/**
 * Card-ish PANs: spaced/dashed 4×4 groups or a contiguous 13–19 digit run.
 * Avoids UUID-shaped ids (8-4-4-4-12).
 */
const CARDISH =
  /(?<!\d)(?:\d{4}(?:[ -]\d{4}){3}|\d{13,19})(?!\d)/g;
/** Rough AU TFN shape as spaced triplets only (avoids UUID fragments). */
const TFNISH = /(?<!\d)\d{3}[ ]\d{3}[ ]\d{3}(?!\d)/g;

export type RedactOptions = {
  /** Default true. */
  secrets?: boolean;
  /** Default true for LLM input; false for customer-facing output unless set. */
  pii?: boolean;
};

export type RedactResult = {
  text: string;
  redacted: boolean;
};

function applyPatterns(
  text: string,
  patterns: { re: RegExp; label: string }[],
): RedactResult {
  let out = text;
  let redacted = false;
  for (const { re, label } of patterns) {
    const next = out.replace(re, label);
    if (next !== out) redacted = true;
    out = next;
  }
  return { text: out, redacted };
}

/** Strip secrets only. */
export function redactSecrets(text: string): string {
  return applyPatterns(text, [{ re: SECRETISH, label: "[REDACTED_SECRET]" }])
    .text;
}

/** Strip rough PII patterns (email / phone / card / TFN-ish). */
export function redactPii(text: string): string {
  return applyPatterns(text, [
    { re: EMAIL, label: "[REDACTED_EMAIL]" },
    { re: PHONE, label: "[REDACTED_PHONE]" },
    { re: CARDISH, label: "[REDACTED_CARD]" },
    { re: TFNISH, label: "[REDACTED_TFN]" },
  ]).text;
}

/**
 * LLM **input** hook — secrets + PII before Bedrock/Anthropic/mock.
 * Prefer this over bare `redact` at gateway boundaries.
 */
export function redactForLlmInput(
  text: string,
  opts: RedactOptions = {},
): string {
  const secrets = opts.secrets !== false;
  const pii = opts.pii !== false;
  let out = text;
  if (secrets) out = redactSecrets(out);
  if (pii) out = redactPii(out);
  return out;
}

/**
 * LLM **output** hook — strip secrets the model may echo.
 * PII off by default so customer replies keep emails/phones when intentional;
 * enable for audit/export paths.
 */
export function redactForLlmOutput(
  text: string,
  opts: RedactOptions = {},
): string {
  const secrets = opts.secrets !== false;
  const pii = opts.pii === true;
  let out = text;
  if (secrets) out = redactSecrets(out);
  if (pii) out = redactPii(out);
  return out;
}

/**
 * Backward-compatible scrubber used by gateways / tools.
 * Aliases to `redactForLlmInput` (secrets + PII).
 */
export function redact(text: string): string {
  return redactForLlmInput(text);
}
