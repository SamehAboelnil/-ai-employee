import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../app-context.js";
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
      const employee = store.connectChannel(
        type as "portal" | "sms" | "email" | "whatsapp",
      );
      return { ok: true, channels: employee.channels };
    },
  );

  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/knowledge/sources",
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      return { sources: [store.kb] };
    },
  );

  app.get<{ Params: { officeId: string; id: string } }>(
    "/v1/offices/:officeId/knowledge/sources/:id",
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      if (req.params.id !== store.kb.id) {
        return reply.code(404).send({ error: "not_found" });
      }
      return store.kb;
    },
  );

  app.post<{ Params: { officeId: string; id: string } }>(
    "/v1/offices/:officeId/knowledge/sources/:id/sync",
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      if (req.params.id !== store.kb.id) {
        return reply.code(404).send({ error: "not_found" });
      }
      await audit.append({
        officeId: req.params.officeId,
        actor: "office-admin",
        type: "kb.sync.started",
        payload: { sourceId: store.kb.id },
      });
      const kb = store.markSynced();
      await audit.append({
        officeId: req.params.officeId,
        actor: "office-admin",
        type: "kb.sync.completed",
        payload: { sourceId: store.kb.id, indexed: kb.chunkCount },
      });
      return { ok: true, source: kb };
    },
  );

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
}
