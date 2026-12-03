import type { PortalRole } from "@ai-employee/foundation-contracts";

export type AuthProviderId = "dev" | "clerk" | "auth0";

export type AuthPrincipal = {
  subject: string;
  email?: string;
  name?: string;
  role: PortalRole;
  /** Offices this principal may access. Empty + ops = all offices. */
  officeIds: string[];
  provider: AuthProviderId;
};

export type HeaderMap = Record<string, string | string[] | undefined>;

export interface AuthProvider {
  readonly id: AuthProviderId;
  /**
   * Resolve the caller from request headers.
   * Returns null when no credentials are present (caller should 401).
   * Throws AuthConfigError when the provider is selected but misconfigured.
   */
  resolve(headers: HeaderMap): Promise<AuthPrincipal | null>;
}

export class AuthConfigError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "AuthConfigError";
    this.code = code;
  }
}

export function headerValue(
  headers: HeaderMap,
  name: string,
): string | undefined {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (raw === undefined) return undefined;
  return Array.isArray(raw) ? raw[0] : raw;
}
