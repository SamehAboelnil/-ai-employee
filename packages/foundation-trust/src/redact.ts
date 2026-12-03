const SECRETISH =
  /\b(api[_-]?key|secret|password|token|bearer\s+[a-z0-9._-]+)\b/gi;

/** Scrub secrets before LLM / logs. */
export function redact(text: string): string {
  return text.replace(SECRETISH, "[REDACTED]");
}
