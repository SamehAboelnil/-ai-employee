import { createHmac, timingSafeEqual } from "node:crypto";
import {
  PortalRoleSchema,
  type PortalRole,
} from "@ai-employee/foundation-contracts";
import {
  AuthConfigError,
  headerValue,
  type AuthPrincipal,
  type AuthProvider,
  type HeaderMap,
} from "./types.js";

/** Plain role header trusted when DEV_AUTH=1 / AUTH_MODE=dev. */
export const DEV_ROLE_HEADER = "x-ai-employee-role";

/** HMAC-signed claim: base64url(payloadJson) + "." + base64url(hmac). */
export const DEV_SIGNED_HEADER = "x-ai-employee-dev-auth";

export type DevAuthClaims = {
  role: PortalRole;
  sub?: string;
  officeId?: string;
  /** Unix seconds; optional expiry. */
  exp?: number;
};

export type DevAuthProviderOptions = {
  /** When true, accept unsigned x-ai-employee-role. */
  trustUnsignedRole: boolean;
  /** HMAC secret for signed-dev header (required if trustUnsignedRole is false). */
  secret?: string;
  /** Default office membership for local principals. */
  demoOfficeId: string;
};

function b64url(buf: Buffer | string): string {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromB64url(s: string): Buffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(b64, "base64");
}

export function signDevAuth(
  claims: DevAuthClaims,
  secret: string,
): string {
  const payload = b64url(JSON.stringify(claims));
  const sig = b64url(createHmac("sha256", secret).update(payload).digest());
  return `${payload}.${sig}`;
}

export function verifyDevAuth(
  token: string,
  secret: string,
): DevAuthClaims | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expected = b64url(
    createHmac("sha256", secret).update(payload).digest(),
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const json = JSON.parse(fromB64url(payload).toString("utf8")) as unknown;
    const parsed = PortalRoleSchema.safeParse(
      (json as { role?: unknown })?.role,
    );
    if (!parsed.success) return null;
    const claims = json as DevAuthClaims;
    if (claims.exp !== undefined && claims.exp * 1000 < Date.now()) {
      return null;
    }
    return { ...claims, role: parsed.data };
  } catch {
    return null;
  }
}

function principalFromClaims(
  claims: DevAuthClaims,
  demoOfficeId: string,
): AuthPrincipal {
  const officeId = claims.officeId ?? demoOfficeId;
  return {
    subject: claims.sub ?? `dev:${claims.role}`,
    name:
      claims.role === "customer"
        ? "Maya"
        : claims.role === "office_admin"
          ? "Sameh"
          : "Ops",
    role: claims.role,
    officeIds: claims.role === "ops" ? [] : [officeId],
    provider: "dev",
  };
}

/**
 * Local-dev AuthProvider — no Clerk account required.
 * Prefer DEV_AUTH=1 + x-ai-employee-role; or signed x-ai-employee-dev-auth.
 */
export class DevAuthProvider implements AuthProvider {
  readonly id = "dev" as const;
  private readonly opts: DevAuthProviderOptions;

  constructor(opts: DevAuthProviderOptions) {
    this.opts = opts;
  }

  async resolve(headers: HeaderMap): Promise<AuthPrincipal | null> {
    const signed = headerValue(headers, DEV_SIGNED_HEADER);
    if (signed) {
      if (!this.opts.secret) {
        throw new AuthConfigError(
          "dev_auth_secret_missing",
          "Signed-dev header present but DEV_AUTH_SECRET is unset",
        );
      }
      const claims = verifyDevAuth(signed, this.opts.secret);
      if (!claims) return null;
      return principalFromClaims(claims, this.opts.demoOfficeId);
    }

    const roleRaw = headerValue(headers, DEV_ROLE_HEADER);
    if (roleRaw) {
      if (!this.opts.trustUnsignedRole) {
        throw new AuthConfigError(
          "dev_unsigned_disabled",
          "Unsigned role header rejected; set DEV_AUTH=1 or send signed-dev header",
        );
      }
      const parsed = PortalRoleSchema.safeParse(roleRaw.trim());
      if (!parsed.success) return null;
      return principalFromClaims(
        { role: parsed.data },
        this.opts.demoOfficeId,
      );
    }

    return null;
  }
}
