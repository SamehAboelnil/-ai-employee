import type { FastifyInstance } from "fastify";
import {
  PortalChatRequestSchema,
  type PortalChatResponse,
} from "@ai-employee/foundation-contracts";
import { z } from "zod";
import { activity, agent, audit, costMeter } from "../app-context.js";
import { store } from "../store.js";

const HumanMessageSchema = z.object({
  body: z.string().min(1),
  actor: z.string().min(1).default("office-admin"),
});

export async function chatRoutes(app: FastifyInstance) {
  app.post<{
    Params: { officeId: string };
    Body: unknown;
  }>("/v1/offices/:officeId/chat", async (req, reply) => {
    const { officeId } = req.params;
    if (officeId !== store.demo.officeId) {
      return reply.code(403).send({ error: "office_forbidden" });
    }

    const parsed = PortalChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
    }

    const { message, customerRef } = parsed.data;
    const caseRow = store.getOrCreateCase({
      officeId,
      caseId: parsed.data.caseId,
      customerRef,
      channel: "portal",
    });

    const isNew = store.listMessages(officeId, caseRow.id).length === 0;
    if (isNew) {
      await audit.append({
        officeId,
        caseId: caseRow.id,
        actor: customerRef,
        type: "case.opened",
        payload: { channel: "portal" },
      });
    }

    store.addMessage({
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
          }))
        : [];

    const response: PortalChatResponse = {
      caseId: caseRow.id,
      turnId: result.turnId,
      outcome: result.outcome,
      reply: result.replyBody ?? "",
      citations,
      activity: activityEvents.map((e) => ({
        type: e.type,
        statusLine: e.statusLine,
      })),
    };

    return response;
  });

  app.get<{
    Params: { officeId: string; caseId: string };
  }>("/v1/offices/:officeId/cases/:caseId", async (req, reply) => {
    const { officeId, caseId } = req.params;
    const caseRow = store.loadCase(officeId, caseId);
    if (!caseRow) return reply.code(404).send({ error: "not_found" });
    return {
      case: caseRow,
      messages: store.listMessages(officeId, caseId),
      employee: store.employee.name,
    };
  });

  app.get<{
    Params: { officeId: string; caseId: string };
  }>("/v1/offices/:officeId/cases/:caseId/activity", async (req, reply) => {
    const { officeId, caseId } = req.params;
    if (!store.loadCase(officeId, caseId)) {
      return reply.code(404).send({ error: "not_found" });
    }
    return { events: await activity.list(officeId, caseId) };
  });

  app.get<{
    Params: { officeId: string; caseId: string };
  }>("/v1/offices/:officeId/cases/:caseId/audit", async (req, reply) => {
    const { officeId, caseId } = req.params;
    if (!store.loadCase(officeId, caseId)) {
      return reply.code(404).send({ error: "not_found" });
    }
    return { events: await audit.list(officeId, caseId) };
  });

  app.post<{
    Params: { officeId: string; caseId: string };
    Body: { actor?: string };
  }>("/v1/offices/:officeId/cases/:caseId/takeover", async (req, reply) => {
    const { officeId, caseId } = req.params;
    const actor = req.body?.actor ?? "office-admin";
    const row = store.takeover(officeId, caseId, actor);
    if (!row) return reply.code(404).send({ error: "not_found" });
    await audit.append({
      officeId,
      caseId,
      actor,
      type: "hitl.takeover",
      payload: {},
    });
    const { activity: activityWriter } = await import("../app-context.js");
    await activityWriter.emit({
      officeId,
      caseId,
      turnId: "00000000-0000-4000-8000-000000000000",
      type: "agent.paused",
      statusLine: "Paused — human takeover",
      payload: { actor },
    });
    return { ok: true, case: row };
  });

  app.post<{
    Params: { officeId: string; caseId: string };
    Body: unknown;
  }>("/v1/offices/:officeId/cases/:caseId/messages", async (req, reply) => {
    const { officeId, caseId } = req.params;
    const caseRow = store.loadCase(officeId, caseId);
    if (!caseRow) return reply.code(404).send({ error: "not_found" });

    const parsed = HumanMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_body" });
    }
    if (!caseRow.takenOverBy) {
      return reply.code(409).send({ error: "case_not_taken_over" });
    }

    const msg = store.addMessage({
      officeId,
      caseId,
      direction: "outbound",
      channel: caseRow.channel,
      body: parsed.data.body,
      actor: parsed.data.actor,
    });
    costMeter.recordMessages(officeId, 1);
    await audit.append({
      officeId,
      caseId,
      actor: parsed.data.actor,
      type: "message.outbound.human",
      payload: { channel: caseRow.channel },
    });
    return { ok: true, message: msg };
  });

  app.get("/v1/platform/offices", async () => {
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
  });

  app.get("/healthz", async () => ({ ok: true }));
}
