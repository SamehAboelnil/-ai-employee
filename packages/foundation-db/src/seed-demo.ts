import { and, eq } from "drizzle-orm";
import type { Db } from "./client.js";
import {
  channelBindings,
  employees,
  offices,
  tenants,
} from "./schema.js";

export type DemoSeedIds = {
  tenantId: string;
  officeId: string;
  employeeId: string;
  employeeName: string;
  jobScopeText?: string;
};

const DEFAULT_CHANNELS: Array<{
  type: string;
  provider: string;
  status: string;
}> = [
  { type: "portal", provider: "portal", status: "connected" },
  { type: "sms", provider: "twilio", status: "stub" },
  { type: "email", provider: "postmark", status: "stub" },
  { type: "whatsapp", provider: "twilio-whatsapp", status: "stub" },
];

/**
 * Idempotent demo tenant/office/employee/channel_bindings for local Compose.
 */
export async function ensureDemoOfficeSeed(
  db: Db,
  ids: DemoSeedIds,
): Promise<void> {
  const jobScope =
    ids.jobScopeText ??
    "Answer from the office handbook. Refuse if unknown. Escalate on request.";

  const existingTenant = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, ids.tenantId))
    .limit(1);
  if (!existingTenant[0]) {
    await db.insert(tenants).values({ id: ids.tenantId, name: "Demo Tenant" });
  }

  const existingOffice = await db
    .select()
    .from(offices)
    .where(eq(offices.id, ids.officeId))
    .limit(1);
  if (!existingOffice[0]) {
    await db.insert(offices).values({
      id: ids.officeId,
      tenantId: ids.tenantId,
      name: "Demo Office",
      status: "active",
      policyJson: {},
    });
  }

  const existingEmployee = await db
    .select()
    .from(employees)
    .where(eq(employees.id, ids.employeeId))
    .limit(1);
  if (!existingEmployee[0]) {
    await db.insert(employees).values({
      id: ids.employeeId,
      officeId: ids.officeId,
      name: ids.employeeName,
      jobScopeText: jobScope,
      status: "on_duty",
    });
  }

  for (const ch of DEFAULT_CHANNELS) {
    const existing = await db
      .select()
      .from(channelBindings)
      .where(
        and(
          eq(channelBindings.officeId, ids.officeId),
          eq(channelBindings.type, ch.type),
        ),
      )
      .limit(1);
    if (!existing[0]) {
      await db.insert(channelBindings).values({
        officeId: ids.officeId,
        type: ch.type,
        provider: ch.provider,
        status: ch.status,
      });
    }
  }
}
