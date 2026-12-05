/**
 * Portal auth helpers — local DEV_AUTH role switcher.
 * Clerk/Auth0 plugs in later via AUTH_MODE on the API; portal keeps sending
 * the active role header (or a Bearer token once wired).
 */

export type PortalRole = "customer" | "office_admin" | "ops";

export const PORTAL_ROLES: { id: PortalRole; label: string }[] = [
  { id: "customer", label: "Customer" },
  { id: "office_admin", label: "Office Admin" },
  { id: "ops", label: "Ops" },
];

export const ROLE_LANDING: Record<
  PortalRole,
  "hire" | "kb" | "workflows" | "chat" | "live" | "audit"
> = {
  customer: "chat",
  office_admin: "hire",
  ops: "live",
};

export const ROLE_SCREENS: Record<
  PortalRole,
  readonly ("hire" | "kb" | "workflows" | "chat" | "live" | "audit")[]
> = {
  customer: ["chat"],
  office_admin: ["hire", "kb", "workflows", "chat", "live", "audit"],
  ops: ["hire", "kb", "workflows", "chat", "live", "audit"],
};

const STORAGE_KEY = "ai-employee.portal.role";

export function roleLabel(role: PortalRole): string {
  return PORTAL_ROLES.find((r) => r.id === role)?.label ?? role;
}

export function loadStoredRole(): PortalRole {
  if (typeof window === "undefined") return "customer";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "customer" || raw === "office_admin" || raw === "ops") {
      return raw;
    }
    // Migrate prior demo id "admin" → office_admin
    if (raw === "admin") return "office_admin";
  } catch {
    // ignore
  }
  return "customer";
}

export function persistRole(role: PortalRole): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, role);
  } catch {
    // ignore
  }
}

/** Headers the portal attaches so API RBAC matches the role switcher. */
export function authHeaders(role: PortalRole): Record<string, string> {
  return {
    "x-ai-employee-role": role,
  };
}
