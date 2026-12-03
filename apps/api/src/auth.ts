import type { FastifyReply, FastifyRequest } from "fastify";
import {
  hasPermission,
  type Permission,
  type PortalRole,
} from "@ai-employee/foundation-contracts";
import {
  AuthConfigError,
  createAuthProvider,
  type AuthPrincipal,
  type AuthProvider,
} from "@ai-employee/foundation-trust";
import { store } from "./store.js";

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthPrincipal;
  }
}

let provider: AuthProvider | undefined;

export function getAuthProvider(): AuthProvider {
  if (!provider) {
    provider = createAuthProvider({ demoOfficeId: store.demo.officeId });
  }
  return provider;
}

/** Test helper — reset cached provider after env changes. */
export function resetAuthProvider(): void {
  provider = undefined;
}

export function canAccessOffice(
  principal: AuthPrincipal,
  officeId: string,
): boolean {
  if (principal.role === "ops") return true;
  if (officeId !== store.demo.officeId) return false;
  if (principal.officeIds.length === 0) return false;
  return principal.officeIds.includes(officeId);
}

async function resolvePrincipal(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthPrincipal | null> {
  try {
    const principal = await getAuthProvider().resolve(
      req.headers as Record<string, string | string[] | undefined>,
    );
    return principal;
  } catch (err) {
    if (err instanceof AuthConfigError) {
      void reply.code(503).send({ error: err.code, message: err.message });
      return null;
    }
    throw err;
  }
}

/**
 * Fastify preHandler — require auth + optional permissions + office scope.
 */
export function requireAuth(options: {
  permissions?: readonly Permission[];
  officeParam?: string;
} = {}) {
  const permissions = options.permissions ?? [];
  const officeParam = options.officeParam ?? "officeId";

  return async (req: FastifyRequest, reply: FastifyReply) => {
    const principal = await resolvePrincipal(req, reply);
    if (reply.sent) return;
    if (!principal) {
      return reply.code(401).send({
        error: "unauthenticated",
        message:
          "Missing auth. Local: set DEV_AUTH=1 and send x-ai-employee-role, or x-ai-employee-dev-auth",
      });
    }

    for (const permission of permissions) {
      if (!hasPermission(principal.role, permission)) {
        return reply.code(403).send({
          error: "forbidden",
          role: principal.role,
          permission,
        });
      }
    }

    const params = req.params as Record<string, string | undefined>;
    const officeId = params[officeParam];
    if (officeId && !canAccessOffice(principal, officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }

    req.auth = principal;
  };
}

export function actorFromAuth(
  principal: AuthPrincipal | undefined,
  fallback: string,
): string {
  if (!principal) return fallback;
  if (principal.role === "office_admin") return "office-admin";
  if (principal.role === "ops") return "ops";
  return principal.name ?? principal.subject ?? fallback;
}

export function roleOf(req: FastifyRequest): PortalRole | undefined {
  return req.auth?.role;
}
