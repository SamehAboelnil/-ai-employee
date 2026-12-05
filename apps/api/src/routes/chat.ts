import type { FastifyInstance } from "fastify";
import {
  EscalationReasonSchema,
  filterAuditEvents,
  HitlReleaseResolutionSchema,
  normalizeEscalationReason,
  PortalChatRequestSchema,
  type PortalChatResponse,
} from "@ai-employee/foundation-contracts";
import { caseHitlTiming } from "@ai-employee/foundation-trust";
import { z } from "zod";
import { actorFromAuth, requireAuth } from "../auth.js";
import {
  activity,
  agent,
  audit,
  channels,
  costMeter,
  persistenceMode,
} from "../app-context.js";
import { hitlHumanLabel } from "../live-case-clarity.js";
import { enqueueChannelSend } from "../outbox-runtime.js";
import { store } from "../store.js";

const HumanMessageSchema = z.object({
  body: z.string().min(1),
  actor: z.string().min(1).optional(),
});

const TakeoverBodySchema = z.object({
  actor: z.string().min(1).optional(),
  reason: EscalationReasonSchema.optional(),
});

const ReleaseBodySchema = z.object({
  actor: z.string().min(1).optional(),
  /** Optional closed resolution outcome for escalation-quality tracking. */
  resolution: HitlReleaseResolutionSchema.optional(),
});

const RequestEscalateBodySchema = z.object({
  message: z.string().min(1).max(500).optional(),
});

function headerOrigin(origin: string | string[] | undefined): string | undefined {
  if (typeof origin === "string" && origin.length > 0) return origin;
  return undefined;
}

export async function chatRoutes(app: FastifyInstance) {
  app.post<{
    Params: { officeId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/chat",
    { preHandler: requireAuth({ permissions: ["chat.write"] }) },
    async (req, reply) => {
      const { officeId } = req.params;
      if (officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const parsed = PortalChatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "invalid_body", details: parsed.error.flatten() });
      }

      const { message, customerRef } = parsed.data;
      const caseRow = await store.getOrCreateCase({
        officeId,
        caseId: parsed.data.caseId,
        customerRef,
        channel: "portal",
      });

      const existingMessages = await store.listMessages(officeId, caseRow.id);
      const isNew = existingMessages.length === 0;
      if (isNew) {
        await audit.append({
          officeId,
          caseId: caseRow.id,
          actor: customerRef,
          type: "case.opened",
          payload: { channel: "portal" },
        });
      }

      await store.addMessage({
        officeId,
        caseId: caseRow.id,
        direction: "inbound",
        channel: "portal",
        body: message,
        actor: customerRef,
      });
      costMeter.recordMessages(officeId, 1);
      caseRow.lastInbound = message;

      await audit.append({
        officeId,
        caseId: caseRow.id,
        actor: customerRef,
        type: "message.inbound",
        payload: { channel: "portal" },
      });

      const result = await agent.turn({
        officeId,
        caseId: caseRow.id,
        trigger: "inbound",
      });

      const activityEvents = await activity.list(
        officeId,
        caseRow.id,
        result.turnId,
      );

      const citations =
        result.outcome === "grounded"
          ? (
              await (async () => {
                const { retriever } = await import("../app-context.js");
                return retriever.search(officeId, message, { k: 3 });
              })()
            ).map((c) => ({
              chunkId: c.chunkId,
              title: c.title,
              excerpt: c.excerpt,
              score: c.score,
              anchor: c.anchor,
              syncedAt: c.syncedAt,
            }))
          : [];

      // Customers get soft outcome only — strip tool activity from chat payload.
      const role = req.auth!.role;
      const activityPayload =
        role === "customer"
          ? []
          : activityEvents.map((e) => ({
              type: e.type,
              statusLine: e.statusLine,
            }));

      const response: PortalChatResponse = {
        caseId: caseRow.id,
        turnId: result.turnId,
        outcome: result.outcome,
        reply: result.replyBody ?? "",
        citations,
        activity: activityPayload,
      };

      return response;
    },
  );

  app.get<{
    Params: { officeId: string; caseId: string };
  }>(
    "/v1/offices/:officeId/cases/:caseId",
    { preHandler: requireAuth({ permissions: ["case.read"] }) },
    async (req, reply) => {
      const { officeId, caseId } = req.params;
      const caseRow = await store.loadCase(officeId, caseId);
      if (!caseRow) return reply.code(404).send({ error: "not_found" });
      return {
        case: caseRow,
        messages: await store.listMessages(officeId, caseId),
        employee: store.employee.name,
      };
    },
  );

  app.get<{
    Params: { officeId: string; caseId: string };
  }>(
    "/v1/offices/:officeId/cases/:caseId/activity",
    { preHandler: requireAuth({ permissions: ["case.activity"] }) },
    async (req, reply) => {
      const { officeId, caseId } = req.params;
      if (!(await store.loadCase(officeId, caseId))) {
        return reply.code(404).send({ error: "not_found" });
      }
      return { events: await activity.list(officeId, caseId) };
    },
  );

  /**
   * Live agent activity SSE (portal Live panel).
   * Snapshot first, then emit `activity` events as rows appear.
   * Poll fallback remains on GET .../activity.
   */
  app.get<{
    Params: { officeId: string; caseId: string };
  }>(
    "/v1/offices/:officeId/cases/:caseId/activity/stream",
    { preHandler: requireAuth({ permissions: ["case.activity"] }) },
    async (req, reply) => {
      const { officeId, caseId } = req.params;
      if (!(await store.loadCase(officeId, caseId))) {
        return reply.code(404).send({ error: "not_found" });
      }

      reply.hijack();
      const origin = headerOrigin(req.headers.origin);
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...(origin
          ? {
              "Access-Control-Allow-Origin": origin,
              "Access-Control-Allow-Credentials": "true",
              Vary: "Origin",
            }
          : {}),
      });

      const writeEvent = (event: string, data: unknown) => {
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        try {
          reply.raw.end();
        } catch {
          // ignore
        }
      };

      req.raw.on("close", close);

      let knownIds = new Set<string>();
      const pushSnapshot = async () => {
        const events = await activity.list(officeId, caseId);
        knownIds = new Set(
          events
            .map((e) => e.id)
            .filter((id): id is string => typeof id === "string"),
        );
        writeEvent("snapshot", { events });
      };

      await pushSnapshot();
      writeEvent("ready", { ok: true });

      const timer = setInterval(() => {
        void (async () => {
          if (closed) return;
          try {
            if (!(await store.loadCase(officeId, caseId))) {
              writeEvent("error", { error: "not_found" });
              close();
              return;
            }
            const events = await activity.list(officeId, caseId);
            const fresh = events.filter(
              (e) => typeof e.id === "string" && !knownIds.has(e.id),
            );
            for (const e of fresh) {
              if (typeof e.id === "string") knownIds.add(e.id);
              writeEvent("activity", { event: e });
            }
            // Heartbeat keeps proxies from idle-closing the stream.
            writeEvent("ping", { at: new Date().toISOString() });
          } catch (err) {
            writeEvent("error", {
              error: err instanceof Error ? err.message : String(err),
            });
            close();
          }
        })();
      }, 1000);
    },
  );

  app.get<{
    Params: { officeId: string; caseId: string };
  }>(
    "/v1/offices/:officeId/cases/:caseId/audit",
    { preHandler: requireAuth({ permissions: ["case.audit"] }) },
    async (req, reply) => {
      const { officeId, caseId } = req.params;
      if (!(await store.loadCase(officeId, caseId))) {
        return reply.code(404).send({ error: "not_found" });
      }
      const events = await audit.list(officeId, caseId);
      const filtered = filterAuditEvents(req.auth!.role, events);
      return {
        events: filtered,
        hitlTiming: caseHitlTiming(filtered),
      };
    },
  );

  /**
   * Customer "request escalate" (Chat CTA) — soft escalate + option-A HITL pause.
   * Auth: chat.write (customer + office_admin + ops).
   */
  app.post<{
    Params: { officeId: string; caseId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/cases/:caseId/request-escalate",
    { preHandler: requireAuth({ permissions: ["chat.write"] }) },
    async (req, reply) => {
      const { officeId, caseId } = req.params;
      if (officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const parsed = RequestEscalateBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body" });
      }
      const caseRow = await store.loadCase(officeId, caseId);
      if (!caseRow) return reply.code(404).send({ error: "not_found" });
      if (caseRow.takenOverBy) {
        return reply.code(409).send({ error: "case_already_taken_over" });
      }

      const message =
        parsed.data.message?.trim() || "Please escalate to a human.";
      const actor =
        actorFromAuth(req.auth, caseRow.customerRef) || "customer";
      await store.addMessage({
        officeId,
        caseId,
        direction: "inbound",
        channel: "portal",
        body: message,
        actor,
      });
      costMeter.recordMessages(officeId, 1);
      caseRow.lastInbound = message;
      await audit.append({
        officeId,
        caseId,
        actor,
        type: "message.inbound",
        payload: { channel: "portal", escalateRequest: true },
      });

      const result = await agent.requestEscalate({
        officeId,
        caseId,
        reason: "customer_requested",
        query: message,
      });

      const response: PortalChatResponse = {
        caseId,
        turnId: result.turnId,
        outcome: result.outcome,
        reply: result.replyBody ?? "",
        citations: [],
        activity: [],
      };
      return response;
    },
  );

  app.post<{
    Params: { officeId: string; caseId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/cases/:caseId/takeover",
    { preHandler: requireAuth({ permissions: ["case.takeover"] }) },
    async (req, reply) => {
      const { officeId, caseId } = req.params;
      const parsed = TakeoverBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body" });
      }
      const actor = actorFromAuth(
        req.auth,
        parsed.data.actor ?? "office-admin",
      );
      const reason = normalizeEscalationReason(
        parsed.data.reason ?? "boss_manual",
      );
      const row = await store.takeover(officeId, caseId, actor);
      if (!row) return reply.code(404).send({ error: "not_found" });
      await audit.append({
        officeId,
        caseId,
        actor,
        type: "hitl.takeover",
        payload: { reason },
      });
      const { activity: activityWriter } = await import("../app-context.js");
      const human = hitlHumanLabel(actor) ?? "Boss";
      await activityWriter.emit({
        officeId,
        caseId,
        turnId: "00000000-0000-4000-8000-000000000000",
        type: "agent.paused",
        statusLine: `Paused — HITL · ${human}`,
        payload: { actor, reason },
      });
      return { ok: true, case: row };
    },
  );

  app.post<{
    Params: { officeId: string; caseId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/cases/:caseId/release",
    { preHandler: requireAuth({ permissions: ["case.takeover"] }) },
    async (req, reply) => {
      const { officeId, caseId } = req.params;
      const parsed = ReleaseBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body" });
      }
      const actor = actorFromAuth(
        req.auth,
        parsed.data.actor ?? "office-admin",
      );
      const existing = await store.loadCase(officeId, caseId);
      if (!existing) return reply.code(404).send({ error: "not_found" });
      if (!existing.takenOverBy) {
        return reply.code(409).send({ error: "case_not_taken_over" });
      }
      const previousActor = existing.takenOverBy;
      const row = await store.release(officeId, caseId);
      if (!row) return reply.code(404).send({ error: "not_found" });
      const resolution = parsed.data.resolution;
      await audit.append({
        officeId,
        caseId,
        actor,
        type: "hitl.release",
        payload: {
          previousActor,
          ...(resolution ? { resolution } : {}),
        },
      });
      const { activity: activityWriter } = await import("../app-context.js");
      await activityWriter.emit({
        officeId,
        caseId,
        turnId: "00000000-0000-4000-8000-000000000000",
        type: "agent.listening",
        statusLine: "Listening",
        payload: { releasedBy: actor, resolution },
      });
      return { ok: true, case: row, resolution: resolution ?? null };
    },
  );

  app.post<{
    Params: { officeId: string; caseId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/cases/:caseId/messages",
    { preHandler: requireAuth({ permissions: ["case.human_message"] }) },
    async (req, reply) => {
      const { officeId, caseId } = req.params;
      const caseRow = await store.loadCase(officeId, caseId);
      if (!caseRow) return reply.code(404).send({ error: "not_found" });

      const parsed = HumanMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body" });
      }
      if (!caseRow.takenOverBy) {
        return reply.code(409).send({ error: "case_not_taken_over" });
      }

      const actor = actorFromAuth(
        req.auth,
        parsed.data.actor ?? "office-admin",
      );

      const channel = caseRow.channel as
        | "portal"
        | "sms"
        | "email"
        | "whatsapp";
      const msg = await store.addMessage({
        officeId,
        caseId,
        direction: "outbound",
        channel,
        body: parsed.data.body,
        actor,
      });
      costMeter.recordMessages(officeId, 1);
      if (channel === "sms") costMeter.recordSmsSegments(officeId, 1);
      await enqueueChannelSend({
        officeId,
        channels,
        idempotencyKey: `channel.send:${msg.id}`,
        payload: {
          channel,
          to: caseRow.customerRef,
          message: { body: parsed.data.body },
          caseId,
          messageId: msg.id,
          actor,
        },
      });
      await audit.append({
        officeId,
        caseId,
        actor,
        type: "message.outbound.human",
        payload: { channel },
      });
      return { ok: true, message: msg };
    },
  );

  app.get(
    "/v1/platform/offices",
    { preHandler: requireAuth({ permissions: ["platform.offices"] }) },
    async () => {
      return {
        offices: [
          {
            id: store.demo.officeId,
            tenantId: store.demo.tenantId,
            name: "Northside Help Desk",
            employee: store.employee.name,
          },
        ],
      };
    },
  );

  app.get("/healthz", async () => ({
    ok: true,
    persistence: persistenceMode,
  }));
}
