/**
 * Stub webhook signature verify — full TrustPlane in later lane.
 */
export function verifyWebhookSignature(_args: {
  raw: Buffer;
  signature?: string;
  secret?: string;
  maxSkewSeconds?: number;
}): boolean {
  // Local/dev: accept when no secret configured.
  if (!_args.secret) return true;
  return Boolean(_args.signature);
}
