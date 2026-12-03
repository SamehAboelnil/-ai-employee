import type { FastifyInstance } from "fastify";
import {
  RegisterKnowledgeSourceSchema,
  KnowledgeSourceTypeSchema,
  UploadSourceConfigSchema,
  UrlSourceConfigSchema,
} from "@ai-employee/foundation-contracts";
import { z } from "zod";
import { actorFromAuth, requireAuth } from "../auth.js";
import { audit } from "../app-context.js";
import {
  ensureDemoOfficeInDb,
  knowledgeRegistry,
  vectorRetriever,
} from "../knowledge-runtime.js";
import { store, type KbSourceState } from "../store.js";

function assertOffice(officeId: string): boolean {
  return officeId === store.demo.officeId;
}

function portalShapeFromDemo(): KbSourceState {
  return store.kb;
}

function portalShapeFromHealth(args: {
  id: string;
  status: string;
  chunks: number;
  lastSyncAt: string | null;
  config: Record<string, unknown>;
  type?: string;
  preview?: { title: string; section: string; excerpt: string };
}): KbSourceState {
  const spaceKey =
    typeof args.config.spaceKey === "string" ? args.config.spaceKey : undefined;
  const folderId =
    typeof args.config.folderId === "string" ? args.config.folderId : undefined;
  const url =
    typeof args.config.url === "string" ? args.config.url : undefined;
  const filename =
    typeof args.config.filename === "string"
      ? args.config.filename
      : typeof args.config.title === "string"
        ? args.config.title
        : spaceKey
          ? `Confluence · ${spaceKey}`
          : folderId
            ? `Google Drive · ${folderId}`
            : url
              ? `URL · ${url}`
              : args.type === "upload"
                ? `Upload · ${args.id.slice(0, 8)}`
                : `source-${args.id.slice(0, 8)}`;
  return {
    id: args.id,
    filename,
    type: args.type,
    status:
      args.status === "healthy" || args.status === "failed" || args.status === "syncing"
        ? args.status
        : args.status === "ready"
          ? "healthy"
          : "failed",
    chunkCount: args.chunks,
    syncedAt: args.lastSyncAt,
    lastJob: {
      indexed: args.chunks,
      errors: args.status === "failed" ? 1 : 0,
      durationMs: 100,
    },
    previewCitation: args.preview ?? {
      title: typeof args.config.title === "string" ? args.config.title : filename,
      section: "§preview",
      excerpt: "Synced knowledge source — search to preview citations.",
    },
  };
}

export async function knowledgeRoutes(app: FastifyInstance) {
  app.post<{
    Params: { officeId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/knowledge/sources",
    { preHandler: requireAuth({ permissions: ["knowledge.write"] }) },
    async (req, reply) => {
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
      parsed.data.type !== "url" &&
      parsed.data.type !== "confluence" &&
      parsed.data.type !== "google_drive"
    ) {
      return reply.code(400).send({
        error: "unsupported_type",
        message: "Supported: upload, url, confluence, google_drive",
      });
    }

    if (parsed.data.type === "upload") {
      const cfg = UploadSourceConfigSchema.safeParse(parsed.data.config);
      if (!cfg.success) {
        return reply.code(400).send({
          error: "invalid_config",
          message: "upload requires config.content (non-empty string)",
          details: cfg.error.flatten(),
        });
      }
    }

    if (parsed.data.type === "url") {
      const cfg = UrlSourceConfigSchema.safeParse(parsed.data.config);
      if (!cfg.success) {
        return reply.code(400).send({
          error: "invalid_config",
          message: "url requires config.url (http/https)",
          details: cfg.error.flatten(),
        });
      }
    }

    if (parsed.data.type === "confluence") {
      const spaceKey = parsed.data.config?.spaceKey;
      if (typeof spaceKey !== "string" || spaceKey.trim().length === 0) {
        return reply.code(400).send({
          error: "invalid_config",
          message: "confluence requires config.spaceKey",
        });
      }
    }

    if (parsed.data.type === "google_drive") {
      const folderId = parsed.data.config?.folderId;
      if (typeof folderId !== "string" || folderId.trim().length === 0) {
        return reply.code(400).send({
          error: "invalid_config",
          message: "google_drive requires config.folderId",
        });
      }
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
  },
  );

  app.post<{
    Params: { officeId: string; id: string };
  }>(
    "/v1/offices/:officeId/knowledge/sources/:id/sync",
    { preHandler: requireAuth({ permissions: ["knowledge.write"] }) },
    async (req, reply) => {
    const { officeId, id } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }

    const actor = actorFromAuth(req.auth, "office-admin");

    // Demo handbook (fixture) — portal Re-sync path.
    if (id === store.kb.id) {
      await audit.append({
        officeId,
        actor,
        type: "kb.sync.started",
        payload: { sourceId: id, mode: "fixture" },
      });
      const kb = await store.markSynced();
      await audit.append({
        officeId,
        actor,
        type: "kb.sync.completed",
        payload: { sourceId: id, indexed: kb.chunkCount },
      });
      return { ok: true, source: kb };
    }

    await ensureDemoOfficeInDb();

    await audit.append({
      officeId,
      actor,
      type: "kb.sync.started",
      payload: { sourceId: id },
    });

    const report = await knowledgeRegistry.syncForOffice(officeId, id);

    await audit.append({
      officeId,
      actor,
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

    const health = await knowledgeRegistry.getHealth(officeId, id);
    const previewHits = await vectorRetriever.search(officeId, "office hours", {
      k: 1,
    });
    const preview = previewHits[0]
      ? {
          title: previewHits[0].title,
          section: previewHits[0].anchor
            ? `§${previewHits[0].anchor}`
            : "§chunk",
          excerpt: previewHits[0].excerpt,
        }
      : undefined;

    const source = portalShapeFromHealth({
      id,
      status: report.status,
      chunks: report.chunks,
      lastSyncAt: report.syncedAt,
      config: health?.config ?? {},
      type: health?.type,
      preview,
    });
    store.kb = {
      ...store.kb,
      chunkCount: Math.max(store.kb.chunkCount, source.chunkCount),
      syncedAt: source.syncedAt,
      status: source.status === "healthy" ? "healthy" : store.kb.status,
      lastJob: source.lastJob,
    };

    return { ok: true, source, report };
  },
  );

  app.get<{
    Params: { officeId: string; id: string };
  }>(
    "/v1/offices/:officeId/knowledge/sources/:id",
    { preHandler: requireAuth({ permissions: ["knowledge.read"] }) },
    async (req, reply) => {
    const { officeId, id } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }

    if (id === store.kb.id) {
      return portalShapeFromDemo();
    }

    const health = await knowledgeRegistry.getHealth(officeId, id);
    if (!health) return reply.code(404).send({ error: "not_found" });
    return portalShapeFromHealth({
      id: health.id,
      status: health.status,
      chunks: health.chunks,
      lastSyncAt: health.lastSyncAt,
      config: health.config,
      type: health.type,
    });
  },
  );

  app.get<{
    Params: { officeId: string };
  }>(
    "/v1/offices/:officeId/knowledge/sources",
    { preHandler: requireAuth({ permissions: ["knowledge.read"] }) },
    async (req, reply) => {
    const { officeId } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }
    const registered = await knowledgeRegistry.store.listSources(officeId);
    const mapped = await Promise.all(
      registered.map(async (s) => {
        const health = await knowledgeRegistry.getHealth(officeId, s.id);
        return portalShapeFromHealth({
          id: s.id,
          status: health?.status ?? s.status,
          chunks: health?.chunks ?? 0,
          lastSyncAt: s.lastSyncAt,
          config: health?.config ?? s.configJson,
          type: s.type,
        });
      }),
    );

    // Always surface the demo handbook first for portal KB Sync.
    return {
      sources: [portalShapeFromDemo(), ...mapped],
      drivers: knowledgeRegistry.listDriverTypes(),
    };
  },
  );

  /** Preview retrieve against ingested vectors (not fixture). */
  app.post<{
    Params: { officeId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/knowledge/search",
    { preHandler: requireAuth({ permissions: ["knowledge.read"] }) },
    async (req, reply) => {
    const { officeId } = req.params;
    if (!assertOffice(officeId)) {
      return reply.code(403).send({ error: "office_forbidden" });
    }
    const body = z
      .object({
        query: z.string().min(1),
        k: z.number().int().positive().max(20).optional(),
      })
      .safeParse(req.body);
    if (!body.success) {
      return reply.code(400).send({ error: "invalid_body" });
    }
    const citations = await vectorRetriever.search(officeId, body.data.query, {
      k: body.data.k,
    });
    return { citations };
  },
  );
}
