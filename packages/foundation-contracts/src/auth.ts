import { z } from "zod";

/**
 * Portal / office RBAC roles (Foundation M0).
 * Maps UX labels: Customer · Office Admin · Ops.
 */
export const PortalRoleSchema = z.enum(["customer", "office_admin", "ops"]);
export type PortalRole = z.infer<typeof PortalRoleSchema>;

export const PORTAL_ROLES = PortalRoleSchema.options;

/** Fine-grained permissions used by API + portal guards. */
export const PermissionSchema = z.enum([
  "chat.write",
  "employee.read",
  "employee.write",
  "channel.connect",
  "knowledge.read",
  "knowledge.write",
  "workflow.read",
  "workflow.write",
  "case.read",
  "case.activity",
  "case.audit",
  "case.takeover",
  "case.human_message",
  "platform.offices",
  "cost_meters.read",
  "demo.role_switch",
]);
export type Permission = z.infer<typeof PermissionSchema>;

const ALL_OFFICE: Permission[] = [
  "chat.write",
  "employee.read",
  "employee.write",
  "channel.connect",
  "knowledge.read",
  "knowledge.write",
  "workflow.read",
  "workflow.write",
  "case.read",
  "case.activity",
  "case.audit",
  "case.takeover",
  "case.human_message",
  "cost_meters.read",
];

export const ROLE_PERMISSIONS: Record<PortalRole, readonly Permission[]> = {
  customer: ["chat.write", "employee.read"],
  office_admin: ALL_OFFICE,
  ops: [...ALL_OFFICE, "platform.offices", "demo.role_switch"],
};

export function hasPermission(
  role: PortalRole,
  permission: Permission,
): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function hasAnyPermission(
  role: PortalRole,
  permissions: readonly Permission[],
): boolean {
  return permissions.some((p) => hasPermission(role, p));
}

/**
 * Audit visibility: customers never; office_admin sees office trail;
 * ops additionally sees platform/impersonation events.
 */
export function canSeeAuditEvent(role: PortalRole, eventType: string): boolean {
  if (role === "customer") return false;
  if (eventType === "auth.impersonation") return role === "ops";
  return role === "office_admin" || role === "ops";
}

export function filterAuditEvents<T extends { type: string }>(
  role: PortalRole,
  events: readonly T[],
): T[] {
  return events.filter((e) => canSeeAuditEvent(role, e.type));
}

/** Screens visible for each role (portal rail). */
export const ROLE_SCREENS: Record<
  PortalRole,
  readonly ("hire" | "kb" | "workflows" | "chat" | "live" | "audit")[]
> = {
  customer: ["chat"],
  office_admin: ["hire", "kb", "workflows", "chat", "live", "audit"],
  ops: ["hire", "kb", "workflows", "chat", "live", "audit"],
};

export function roleLabel(role: PortalRole): string {
  if (role === "office_admin") return "Office Admin";
  if (role === "ops") return "Ops";
  return "Customer";
}
