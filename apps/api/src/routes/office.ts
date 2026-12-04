import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  resolveEmailHireStatus,
  resolveSmsHireStatus,
  resolveWhatsAppHireStatus,
} from "@ai-employee/foundation-channels";
import { getPack } from "@ai-employee/foundation-contracts";
import { aggregateOfficeMetrics } from "@ai-employee/foundation-trust";
import { requireAuth } from "../auth.js";
import { audit, costMeter } from "../app-context.js";
import { buildOfficeHealth } from "../office-health-runtime.js";
import { store } from "../store.js";

const EmployeePutSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  jobScope: z.string().min(1).max(2000).optional(),
  /** null clears pack selection (Foundation handbook-only). */
  packId: z.string().min(1).nullable().optional(),
  /** Empty-KB refuse vs escalate — Hire knob; env is fallback only. */
  emptyRetrievePolicy: z.enum(["refuse", "escalate"]).optional(),
});

const ConnectSchema = z.object({
  // reserved for provider tokens later
  externalId: z.string().optional(),
});

export async function officeRoutes(app: FastifyInstance) {
  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/employee",
    { preHandler: requireAuth({ permissions: ["employee.read"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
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
    { preHandler: requireAuth({ permissions: ["employee.write"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const parsed = EmployeePutSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body" });
      }
      if (parsed.data.packId) {
        const pack = getPack(parsed.data.packId);
        if (!pack || !pack.enabled) {
          return reply.code(400).send({ error: "unknown_pack" });
        }
      }
      const employee = await store.updateEmployee(parsed.data);
      return { ok: true, employee };
    },
  );

  app.post<{ Params: { officeId: string; type: string }; Body: unknown }>(
    "/v1/offices/:officeId/channels/:type/connect",
    { preHandler: requireAuth({ permissions: ["channel.connect"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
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
      const employee = await store.connectChannel(channel, status);
      return { ok: true, channels: employee.channels };
    },
  );

  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/cases",
    { preHandler: requireAuth({ permissions: ["case.read"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const caseRows = await store.listCases(req.params.officeId);
      const cases = await Promise.all(
        caseRows.map(async (c) => ({
          id: c.id,
          channel: c.channel,
          customerRef: c.customerRef,
          takenOverBy: c.takenOverBy ?? null,
          messageCount: (await store.listMessages(req.params.officeId, c.id))
            .length,
        })),
      );
      return { cases };
    },
  );

  /** Rough M0 cost meters (in-memory; schema also has cost_meters). */
  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/cost-meters",
    { preHandler: requireAuth({ permissions: ["cost_meters.read"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      return { meter: costMeter.snapshot(req.params.officeId) };
    },
  );

  /**
   * Office health aggregate — runtime + channels + KB lag + last good turn.
   * Not process /healthz alone. Auth: cost_meters.read (office_admin + ops).
   */
  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/health",
    { preHandler: requireAuth({ permissions: ["cost_meters.read"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const health = await buildOfficeHealth(req.params.officeId);
      return { health };
    },
  );

  /**
   * Thin escalation / performance rollup from audit (AE-61 + AE-63 Shoulds).
   * Auth: cost_meters.read (office_admin + ops) — same family as health.
   */
  app.get<{
    Params: { officeId: string };
    Querystring: { windowStart?: string };
  }>(
    "/v1/offices/:officeId/metrics",
    { preHandler: requireAuth({ permissions: ["cost_meters.read"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const events = await audit.list(req.params.officeId);
      const cases = await store.listCases(req.params.officeId);
      const metrics = aggregateOfficeMetrics({
        officeId: req.params.officeId,
        events,
        cases: cases.map((c) => ({
          id: c.id,
          takenOverBy: c.takenOverBy ?? null,
        })),
        windowStart: req.query.windowStart ?? null,
      });
      return { metrics };
    },
  );

  /**
   * TrustPlane offboard stub — Ops-only. Clears office runtime data;
   * audit trail keeps `office.offboarded` (+ prior evidence).
   */
  app.post<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/offboard",
    { preHandler: requireAuth({ permissions: ["platform.offices"] }) },
    async (req, reply) => {
      const { officeId } = req.params;
      if (officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const result = await store.offboardOffice(officeId);
      // Best-effort KB mirror clear via knowledge registry (ingest sources).
      try {
        const { knowledgeRegistry } = await import("../knowledge-runtime.js");
        const sources = await knowledgeRegistry.store.listSources(officeId);
        for (const src of sources) {
          await knowledgeRegistry.store.updateSourceStatus(src.id, {
            status: "offboarded",
            lastError: "office_offboarded",
          });
        }
        result.cleared.knowledgeSources = Math.max(
          result.cleared.knowledgeSources,
          sources.length,
        );
      } catch {
        // Soft — runtime store already cleared PG knowledge when mode=postgres.
      }
      await audit.append({
        officeId,
        actor: "ops",
        type: "office.offboarded",
        payload: { cleared: result.cleared },
      });
      return { ok: true, ...result };
    },
  );
}
