import type { FastifyInstance } from "fastify";
import {
  RegisterKnowledgeSourceSchema,
  KnowledgeSourceTypeSchema,
} from "@ai-employee/foundation-contracts";
import { z } from "zod";
import { audit } from "../app-context.js";
import {
  ensureDemoOfficeInDb,
  knowledgeRegistry,
  vectorRetriever,
} from "../knowledge-runtime.js";
import { store } from "../store.js";

function assertOffice(officeId: string): boolean {
  return officeId === store.demo.officeId;
}

export async function knowledgeRoutes(app: FastifyInstance) {
  app.post<{
    Params: { officeId: string };
    Body: unknown;
  }>("/v1/offices/:officeId/knowledge/sources", async (req, reply) => {
    const { officeId } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }

    const parsed = RegisterKnowledgeSourceSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: "invalid_body", details: parsed.error.flatten() });
    }

    const typeCheck = KnowledgeSourceTypeSchema.safeParse(parsed.data.type);
    if (!typeCheck.success) {
      return reply.code(400).send({ error: "invalid_type" });
    }

    if (
      parsed.data.type !== "upload" &&
      parsed.data.type !== "url"
    ) {
      return reply.code(400).send({
        error: "unsupported_type",
        message: "M0 ships upload + url; confluence/google_drive after spike",
      });
    }

    try {
      await ensureDemoOfficeInDb();
      const source = await knowledgeRegistry.registerSource({
        officeId,
        type: parsed.data.type,
        config: parsed.data.config,
      });
      return reply.code(201).send({
        id: source.id,
        officeId: source.officeId,
        type: source.type,
        status: source.status,
        drivers: knowledgeRegistry.listDriverTypes(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: "register_failed", message });
    }
  });

  app.post<{
    Params: { officeId: string; id: string };
  }>("/v1/offices/:officeId/knowledge/sources/:id/sync", async (req, reply) => {
    const { officeId, id } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }

    await ensureDemoOfficeInDb();

    await audit.append({
      officeId,
      actor: "office-admin",
      type: "kb.sync.started",
      payload: { sourceId: id },
    });

    const report = await knowledgeRegistry.syncForOffice(officeId, id);

    await audit.append({
      officeId,
      actor: "office-admin",
      type: report.status === "healthy" ? "kb.sync.completed" : "kb.sync.failed",
      payload: {
        sourceId: id,
        documents: report.documents,
        chunks: report.chunks,
        error: report.error,
      },
    });

    if (report.error === "source_not_found") {
      return reply.code(404).send({ error: "not_found", report });
    }
    return report;
  });

  app.get<{
    Params: { officeId: string; id: string };
  }>("/v1/offices/:officeId/knowledge/sources/:id", async (req, reply) => {
    const { officeId, id } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }

    const health = await knowledgeRegistry.getHealth(officeId, id);
    if (!health) return reply.code(404).send({ error: "not_found" });
    return health;
  });

  app.get<{
    Params: { officeId: string };
  }>("/v1/offices/:officeId/knowledge/sources", async (req, reply) => {
    const { officeId } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }
    const sources = await knowledgeRegistry.store.listSources(officeId);
    return {
      sources: sources.map((s) => ({
        id: s.id,
        type: s.type,
        status: s.status,
        lastSyncAt: s.lastSyncAt,
        lastError: s.lastError,
      })),
      drivers: knowledgeRegistry.listDriverTypes(),
    };
  });

  /** Preview retrieve against ingested vectors (not fixture). */
  app.post<{
    Params: { officeId: string };
    Body: unknown;
  }>("/v1/offices/:officeId/knowledge/search", async (req, reply) => {
    const { officeId } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }
    const body = z
      .object({ query: z.string().min(1), k: z.number().int().positive().max(20).optional() })
      .safeParse(req.body);
    if (!body.success) {
      return reply.code(400).send({ error: "invalid_body" });
    }
    const citations = await vectorRetriever.search(officeId, body.data.query, {
      k: body.data.k,
    });
    return { citations };
  });
}
