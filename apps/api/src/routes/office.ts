import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  resolveEmailHireStatus,
  resolveSmsHireStatus,
  resolveWhatsAppHireStatus,
} from "@ai-employee/foundation-channels";
import { costMeter } from "../app-context.js";
import { store } from "../store.js";

const EmployeePutSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  jobScope: z.string().min(1).max(2000).optional(),
});

const ConnectSchema = z.object({
  // reserved for provider tokens later
  externalId: z.string().optional(),
});

function assertOffice(officeId: string) {
  return officeId === store.demo.officeId;
}

export async function officeRoutes(app: FastifyInstance) {
  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/employee",
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      return {
        id: store.demo.employeeId,
        officeId: store.demo.officeId,
        ...store.employee,
      };
    },
  );

  app.put<{ Params: { officeId: string }; Body: unknown }>(
    "/v1/offices/:officeId/employee",
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const parsed = EmployeePutSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body" });
      }
      const employee = store.updateEmployee(parsed.data);
      return { ok: true, employee };
    },
  );

  app.post<{ Params: { officeId: string; type: string }; Body: unknown }>(
    "/v1/offices/:officeId/channels/:type/connect",
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const type = req.params.type.toLowerCase();
      if (!["portal", "sms", "email", "whatsapp"].includes(type)) {
        return reply.code(400).send({ error: "unknown_channel" });
      }
      ConnectSchema.safeParse(req.body ?? {});
      const channel = type as "portal" | "sms" | "email" | "whatsapp";
      const status =
        channel === "sms"
          ? resolveSmsHireStatus()
          : channel === "email"
            ? resolveEmailHireStatus()
            : channel === "whatsapp"
              ? resolveWhatsAppHireStatus()
              : "connected";
      const employee = store.connectChannel(channel, status);
      return { ok: true, channels: employee.channels };
    },
  );

  // Knowledge routes live in routes/knowledge.ts (registry + demo handbook).

  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/cases",
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const cases = store.listCases(req.params.officeId).map((c) => ({
        id: c.id,
        channel: c.channel,
        customerRef: c.customerRef,
        takenOverBy: c.takenOverBy ?? null,
        messageCount: store.listMessages(req.params.officeId, c.id).length,
      }));
      return { cases };
    },
  );

  /** Rough M0 cost meters (in-memory; schema also has cost_meters). */
  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/cost-meters",
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      return { meter: costMeter.snapshot(req.params.officeId) };
    },
  );
}
