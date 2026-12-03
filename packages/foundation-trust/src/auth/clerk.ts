import {
  AuthConfigError,
  headerValue,
  type AuthPrincipal,
  type AuthProvider,
  type HeaderMap,
} from "./types.js";

export type ClerkAuthProviderOptions = {
  secretKey?: string;
  /** Map Clerk publicMetadata.role → PortalRole; wired when verify lands. */
  demoOfficeId: string;
};

/**
 * Clerk AuthN seam — not fully wired in M0.
 * Selecting AUTH_MODE=clerk without CLERK_SECRET_KEY fails closed.
 * Swap `resolve` body for @clerk/backend verifyToken when keys are present.
 */
export class ClerkAuthProvider implements AuthProvider {
  readonly id = "clerk" as const;
  private readonly opts: ClerkAuthProviderOptions;

  constructor(opts: ClerkAuthProviderOptions) {
    this.opts = opts;
  }

  async resolve(headers: HeaderMap): Promise<AuthPrincipal | null> {
    if (!this.opts.secretKey) {
      throw new AuthConfigError(
        "clerk_not_configured",
        "AUTH_MODE=clerk requires CLERK_SECRET_KEY (use AUTH_MODE=dev / DEV_AUTH=1 locally)",
      );
    }
    const auth = headerValue(headers, "authorization");
    if (!auth || !auth.toLowerCase().startsWith("bearer ")) {
      return null;
    }
    // Placeholder: JWT verification lands with Clerk SDK.
    // Keep type surface stable so API middleware does not change.
    void headers;
    throw new AuthConfigError(
      "clerk_verify_not_wired",
      "Clerk JWT verify is not wired yet — use AUTH_MODE=dev for local",
    );
  }
}
