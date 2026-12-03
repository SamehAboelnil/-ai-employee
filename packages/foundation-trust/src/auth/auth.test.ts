import { describe, expect, it } from "vitest";
import {
  canSeeAuditEvent,
  hasPermission,
} from "@ai-employee/foundation-contracts";
import {
  createAuthProvider,
  DEV_ROLE_HEADER,
  DEV_SIGNED_HEADER,
  DevAuthProvider,
  signDevAuth,
  verifyDevAuth,
} from "./index.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";
const SECRET = "local-dev-secret";

describe("dev auth", () => {
  it("trusts unsigned role when DEV_AUTH enabled", async () => {
    const provider = new DevAuthProvider({
      trustUnsignedRole: true,
      demoOfficeId: OFFICE,
    });
    const p = await provider.resolve({
      [DEV_ROLE_HEADER]: "office_admin",
    });
    expect(p?.role).toBe("office_admin");
    expect(p?.provider).toBe("dev");
    expect(p?.officeIds).toEqual([OFFICE]);
  });

  it("rejects unknown role", async () => {
    const provider = new DevAuthProvider({
      trustUnsignedRole: true,
      demoOfficeId: OFFICE,
    });
    const p = await provider.resolve({ [DEV_ROLE_HEADER]: "superuser" });
    expect(p).toBeNull();
  });

  it("signs and verifies signed-dev header", async () => {
    const token = signDevAuth({ role: "ops", sub: "dev-ops" }, SECRET);
    const claims = verifyDevAuth(token, SECRET);
    expect(claims?.role).toBe("ops");

    const provider = new DevAuthProvider({
      trustUnsignedRole: false,
      secret: SECRET,
      demoOfficeId: OFFICE,
    });
    const p = await provider.resolve({ [DEV_SIGNED_HEADER]: token });
    expect(p?.role).toBe("ops");
    expect(p?.subject).toBe("dev-ops");
  });

  it("rejects tampered signed-dev token", () => {
    const token = signDevAuth({ role: "customer" }, SECRET);
    expect(verifyDevAuth(token + "x", SECRET)).toBeNull();
  });
});

describe("createAuthProvider", () => {
  it("defaults to dev", () => {
    const p = createAuthProvider({ env: {}, demoOfficeId: OFFICE });
    expect(p.id).toBe("dev");
  });

  it("selects clerk mode", () => {
    const p = createAuthProvider({
      env: { AUTH_MODE: "clerk", CLERK_SECRET_KEY: "sk_test" },
      demoOfficeId: OFFICE,
    });
    expect(p.id).toBe("clerk");
  });
});

describe("RBAC helpers", () => {
  it("customer cannot takeover or hire", () => {
    expect(hasPermission("customer", "case.takeover")).toBe(false);
    expect(hasPermission("customer", "employee.write")).toBe(false);
    expect(hasPermission("customer", "case.audit")).toBe(false);
    expect(hasPermission("customer", "chat.write")).toBe(true);
  });

  it("office_admin can takeover + hire; not platform", () => {
    expect(hasPermission("office_admin", "case.takeover")).toBe(true);
    expect(hasPermission("office_admin", "employee.write")).toBe(true);
    expect(hasPermission("office_admin", "platform.offices")).toBe(false);
  });

  it("ops sees impersonation audit; admin does not", () => {
    expect(canSeeAuditEvent("ops", "auth.impersonation")).toBe(true);
    expect(canSeeAuditEvent("office_admin", "auth.impersonation")).toBe(false);
    expect(canSeeAuditEvent("office_admin", "hitl.takeover")).toBe(true);
    expect(canSeeAuditEvent("customer", "hitl.takeover")).toBe(false);
  });
});
