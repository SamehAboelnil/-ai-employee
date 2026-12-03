import { Auth0AuthProvider } from "./auth0.js";
import { ClerkAuthProvider } from "./clerk.js";
import { DevAuthProvider } from "./dev.js";
import type { AuthProvider } from "./types.js";

export type AuthMode = "dev" | "clerk" | "auth0";

export function resolveAuthMode(
  env: NodeJS.ProcessEnv = process.env,
): AuthMode {
  const explicit = (env.AUTH_MODE ?? "").trim().toLowerCase();
  if (explicit === "clerk" || explicit === "auth0" || explicit === "dev") {
    return explicit;
  }
  // Default local path: DEV_AUTH=1 or unset → dev (Compose stays green).
  if (env.DEV_AUTH === "0" && env.CLERK_SECRET_KEY) return "clerk";
  return "dev";
}

export function isDevAuthEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.DEV_AUTH === "0") return false;
  if (env.DEV_AUTH === "1") return true;
  return resolveAuthMode(env) === "dev";
}

export type CreateAuthProviderOptions = {
  env?: NodeJS.ProcessEnv;
  demoOfficeId?: string;
};

/**
 * Pick AuthProvider from env. Local Compose defaults to DevAuthProvider.
 * Production: set AUTH_MODE=clerk (or auth0) + provider secrets.
 */
export function createAuthProvider(
  opts: CreateAuthProviderOptions = {},
): AuthProvider {
  const env = opts.env ?? process.env;
  const demoOfficeId =
    opts.demoOfficeId ??
    env.DEMO_OFFICE_ID ??
    "11111111-1111-4111-8111-111111111111";
  const mode = resolveAuthMode(env);

  if (mode === "clerk") {
    return new ClerkAuthProvider({
      secretKey: env.CLERK_SECRET_KEY,
      demoOfficeId,
    });
  }
  if (mode === "auth0") {
    return new Auth0AuthProvider({
      domain: env.AUTH0_DOMAIN,
      audience: env.AUTH0_AUDIENCE,
      demoOfficeId,
    });
  }

  return new DevAuthProvider({
    trustUnsignedRole: isDevAuthEnabled(env),
    secret: env.DEV_AUTH_SECRET,
    demoOfficeId,
  });
}
