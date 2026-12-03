import {
  AuthConfigError,
  headerValue,
  type AuthPrincipal,
  type AuthProvider,
  type HeaderMap,
} from "./types.js";

export type Auth0AuthProviderOptions = {
  domain?: string;
  audience?: string;
  demoOfficeId: string;
};

/**
 * Auth0 seam — alternate to Clerk (build-spec L10).
 * Same fail-closed pattern; plug jwks verify later without changing callers.
 */
export class Auth0AuthProvider implements AuthProvider {
  readonly id = "auth0" as const;
  private readonly opts: Auth0AuthProviderOptions;

  constructor(opts: Auth0AuthProviderOptions) {
    this.opts = opts;
  }

  async resolve(headers: HeaderMap): Promise<AuthPrincipal | null> {
    if (!this.opts.domain || !this.opts.audience) {
      throw new AuthConfigError(
        "auth0_not_configured",
        "AUTH_MODE=auth0 requires AUTH0_DOMAIN + AUTH0_AUDIENCE (use AUTH_MODE=dev locally)",
      );
    }
    const auth = headerValue(headers, "authorization");
    if (!auth || !auth.toLowerCase().startsWith("bearer ")) {
      return null;
    }
    void headers;
    throw new AuthConfigError(
      "auth0_verify_not_wired",
      "Auth0 JWT verify is not wired yet — use AUTH_MODE=dev for local",
    );
  }
}
