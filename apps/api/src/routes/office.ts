import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  resolveEmailHireStatus,
  resolveSmsHireStatus,
  resolveWhatsAppHireStatus,
} from "@ai-employee/foundation-channels";
import { getPack } from "@ai-employee/foundation-contracts";
import { aggregateOfficeMetrics } from "@ai-employee/foundation-trust";
import { requireAuth, roleOf } from "../auth.js";
import { activity, audit, costMeter } from "../app-context.js";
import { deriveEmployeePresence } from "../employee-presence.js";
import {
  activeCaseView,
  pickPreferredLiveCase,
  sortCasesForLive,
} from "../live-case-clarity.js";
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

  /**
   * Employee presence + live-window narrative for Boss/Customer strip.
   * Auth: employee.read (customers included). Soft labels for customer role.
   * Optional caseId — customers should pass their Chat case only.
   */
  app.get<{
    Params: { officeId: string };
    Querystring: { caseId?: string };
  }>(
    "/v1/offices/:officeId/employee/presence",
    { preHandler: requireAuth({ permissions: ["employee.read"] }) },
    async (req, reply) => {
      const { officeId } = req.params;
      if (officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const role = roleOf(req) ?? "customer";
      const employee = store.employee;
      let activeCaseId: string | null = null;
      let takenOverBy: string | null = null;
      let activeCase: ReturnType<typeof activeCaseView> | null = null;
      let events: Awaited<ReturnType<typeof activity.list>> = [];

      const requested = req.query.caseId?.trim();
      if (requested) {
        const row = await store.loadCase(officeId, requested);
        if (!row) {
          return reply.code(404).send({ error: "case_not_found" });
        }
        // Customers never list cases — they only pass their Chat caseId.
        // Without caseId they stay idle (no auto-pick of another party's case).
        activeCaseId = row.id;
        takenOverBy = row.takenOverBy ?? null;
        activeCase = activeCaseView({
          id: row.id,
          channel: row.channel,
          customerRef: row.customerRef,
          takenOverBy,
        });
        events = await activity.list(officeId, row.id);
      } else if (role === "office_admin" || role === "ops") {
        const caseRows = await store.listCases(officeId);
        const withCounts = await Promise.all(
          caseRows.map(async (c) => ({
            id: c.id,
            channel: c.channel,
            customerRef: c.customerRef,
            takenOverBy: c.takenOverBy ?? null,
            messageCount: (await store.listMessages(officeId, c.id)).length,
          })),
        );
        // Prefer most recent paused (HITL), else most recent open by activity.
        const pick = pickPreferredLiveCase(withCounts);
        if (pick) {
          activeCaseId = pick.id;
          takenOverBy = pick.takenOverBy ?? null;
          activeCase = activeCaseView(pick);
          events = await activity.list(officeId, pick.id);
        }
      }

      const derived = deriveEmployeePresence({
        role,
        employeeStatus: employee.status,
        takenOverBy,
        activeCaseId,
        events,
      });

      return {
        employee: {
          id: store.demo.employeeId,
          name: employee.name,
          avatarInitial: employee.avatarInitial,
          status: employee.status,
        },
        ...derived,
        activeCase,
        evaluatedAt: new Date().toISOString(),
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
      const enriched = await Promise.all(
        caseRows.map(async (c) => {
          const takenOverBy = c.takenOverBy ?? null;
          const view = activeCaseView({
            id: c.id,
            channel: c.channel,
            customerRef: c.customerRef,
            takenOverBy,
          });
          return {
            id: c.id,
            channel: c.channel,
            customerRef: c.customerRef,
            takenOverBy,
            takenOverByLabel: view.takenOverByLabel,
            persona: view.persona,
            title: view.title,
            messageCount: (await store.listMessages(req.params.officeId, c.id))
              .length,
          };
        }),
      );
      return { cases: sortCasesForLive(enriched) };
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
