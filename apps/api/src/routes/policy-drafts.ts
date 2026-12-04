import type { FastifyInstance } from "fastify";
import {
  ApprovePolicyDraftSchema,
  CreatePolicyDraftSchema,
  PolicyDraftStatusSchema,
  UpdatePolicyDraftSchema,
} from "@ai-employee/foundation-contracts";
import { actorFromAuth, requireAuth } from "../auth.js";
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

function defaultTitle(body: string): string {
  const line = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return "Policy from Live";
  const clipped = line.replace(/^#+\s*/, "").slice(0, 80);
  return clipped.length > 0 ? clipped : "Policy from Live";
}

/**
 * Boss (Office Admin) promote HITL/human reply → KB draft → approve → sync.
 * No silent learning: drafts stay out of knowledge until explicit approve+sync.
 */
export async function policyDraftRoutes(app: FastifyInstance) {
  app.post<{
    Params: { officeId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/policy-drafts",
    { preHandler: requireAuth({ permissions: ["knowledge.write"] }) },
    async (req, reply) => {
      const { officeId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const parsed = CreatePolicyDraftSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "invalid_body", details: parsed.error.flatten() });
      }

      const caseRow = await store.loadCase(officeId, parsed.data.caseId);
      if (!caseRow) return reply.code(404).send({ error: "case_not_found" });

      const messages = await store.listMessages(officeId, parsed.data.caseId);
      const message = messages.find((m) => m.id === parsed.data.messageId);
      if (!message) {
        return reply.code(404).send({ error: "message_not_found" });
      }
      if (message.direction !== "outbound") {
        return reply.code(400).send({ error: "message_not_outbound" });
      }
      // Human HITL replies only — GenericAgent persists AI outbound as actor "employee".
      if (message.actor === "employee") {
        return reply.code(400).send({ error: "message_not_human" });
      }

      const body = message.body.trim();
      if (!body) {
        return reply.code(400).send({ error: "message_empty" });
      }

      // Idempotent: same message → same open draft.
      const existing = (await store.listPolicyDrafts(officeId)).find(
        (d) =>
          d.messageId === message.id &&
          (d.status === "draft" || d.status === "approved"),
      );
      if (existing) {
        return { ok: true, draft: existing, deduped: true };
      }

      const createdBy = actorFromAuth(req.auth, "office-admin");
      const draft = await store.createPolicyDraft({
        officeId,
        caseId: parsed.data.caseId,
        messageId: message.id,
        kind: parsed.data.kind ?? "kb_article",
        title: parsed.data.title?.trim() || defaultTitle(body),
        body,
        createdBy,
      });

      await audit.append({
        officeId,
        caseId: parsed.data.caseId,
        actor: createdBy,
        type: "kb.draft.created",
        payload: {
          draftId: draft.id,
          messageId: message.id,
          title: draft.title,
          kind: draft.kind,
        },
      });

      return reply.code(201).send({ ok: true, draft });
    },
  );

  app.get<{
    Params: { officeId: string };
    Querystring: { status?: string };
  }>(
    "/v1/offices/:officeId/policy-drafts",
    { preHandler: requireAuth({ permissions: ["knowledge.read"] }) },
    async (req, reply) => {
      const { officeId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      let statusFilter:
        | "draft"
        | "approved"
        | "synced"
        | "rejected"
        | undefined;
      if (req.query.status) {
        const parsed = PolicyDraftStatusSchema.safeParse(req.query.status);
        if (!parsed.success) {
          return reply.code(400).send({ error: "invalid_status" });
        }
        statusFilter = parsed.data;
      }
      const drafts = await store.listPolicyDrafts(officeId, {
        status: statusFilter,
      });
      return { drafts };
    },
  );

  app.get<{
    Params: { officeId: string; draftId: string };
  }>(
    "/v1/offices/:officeId/policy-drafts/:draftId",
    { preHandler: requireAuth({ permissions: ["knowledge.read"] }) },
    async (req, reply) => {
      const { officeId, draftId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const draft = await store.getPolicyDraft(officeId, draftId);
      if (!draft) return reply.code(404).send({ error: "not_found" });
      return { draft };
    },
  );

  /** Edit title/body while draft is still open (not synced/rejected). */
  app.patch<{
    Params: { officeId: string; draftId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/policy-drafts/:draftId",
    { preHandler: requireAuth({ permissions: ["knowledge.write"] }) },
    async (req, reply) => {
      const { officeId, draftId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const parsed = UpdatePolicyDraftSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      if (
        parsed.data.title === undefined &&
        parsed.data.body === undefined
      ) {
        return reply.code(400).send({ error: "nothing_to_update" });
      }

      const draft = await store.getPolicyDraft(officeId, draftId);
      if (!draft) return reply.code(404).send({ error: "not_found" });
      if (draft.status === "synced" || draft.status === "rejected") {
        return reply.code(409).send({ error: "draft_not_editable" });
      }

      const next = await store.updatePolicyDraft(officeId, draftId, {
        ...(parsed.data.title !== undefined
          ? { title: parsed.data.title.trim() }
          : {}),
        ...(parsed.data.body !== undefined
          ? { body: parsed.data.body.trim() }
          : {}),
      });
      return { ok: true, draft: next };
    },
  );

  /** Discard a pending promote so it does not clutter KB Sync. */
  app.post<{
    Params: { officeId: string; draftId: string };
    Body: { actor?: string };
  }>(
    "/v1/offices/:officeId/policy-drafts/:draftId/reject",
    { preHandler: requireAuth({ permissions: ["knowledge.write"] }) },
    async (req, reply) => {
      const { officeId, draftId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const draft = await store.getPolicyDraft(officeId, draftId);
      if (!draft) return reply.code(404).send({ error: "not_found" });
      if (draft.status === "synced") {
        return reply.code(409).send({ error: "draft_already_synced" });
      }
      if (draft.status === "rejected") {
        return { ok: true, draft, deduped: true };
      }

      const actor = actorFromAuth(req.auth, req.body?.actor ?? "office-admin");
      const rejectedAt = new Date().toISOString();
      const next = await store.updatePolicyDraft(officeId, draftId, {
        status: "rejected",
        rejectedBy: actor,
        rejectedAt,
      });

      await audit.append({
        officeId,
        caseId: draft.caseId,
        actor,
        type: "kb.draft.rejected",
        payload: {
          draftId: draft.id,
          title: draft.title,
          kind: draft.kind,
        },
      });

      return { ok: true, draft: next };
    },
  );

  /**
   * Explicit Office Admin approve → register upload source → sync into office KB.
   * One deliberate action; never silent. Uses edited title/body on the draft.
   */
  app.post<{
    Params: { officeId: string; draftId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/policy-drafts/:draftId/approve",
    { preHandler: requireAuth({ permissions: ["knowledge.write"] }) },
    async (req, reply) => {
      const { officeId, draftId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const parsed = ApprovePolicyDraftSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "invalid_body", details: parsed.error.flatten() });
      }

      const draft = await store.getPolicyDraft(officeId, draftId);
      if (!draft) return reply.code(404).send({ error: "not_found" });
      if (draft.status === "rejected") {
        return reply.code(409).send({ error: "draft_rejected" });
      }
      if (draft.status === "synced") {
        return { ok: true, draft, deduped: true };
      }

      const actor = actorFromAuth(
        req.auth,
        parsed.data.actor ?? "office-admin",
      );
      const approvedAt = new Date().toISOString();
      const title =
        parsed.data.title?.trim() || draft.title.trim() || "Policy from Live";
      const body = parsed.data.body?.trim() || draft.body.trim();
      if (!body) {
        return reply.code(400).send({ error: "body_empty" });
      }

      let next = await store.updatePolicyDraft(officeId, draftId, {
        status: "approved",
        approvedBy: actor,
        approvedAt,
        title,
        body,
      });
      if (!next) return reply.code(404).send({ error: "not_found" });

      await audit.append({
        officeId,
        caseId: draft.caseId,
        actor,
        type: "kb.draft.approved",
        payload: {
          draftId: draft.id,
          title,
          kind: draft.kind,
        },
      });

      await ensureDemoOfficeInDb();

      const filename = `${title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 48) || "policy-draft"}.md`;

      const content = `# ${title}\n\n${body}\n`;

      await audit.append({
        officeId,
        caseId: draft.caseId,
        actor,
        type: "kb.sync.started",
        payload: {
          draftId: draft.id,
          mode: "policy_draft",
        },
      });

      let sourceId = draft.knowledgeSourceId;
      try {
        if (!sourceId) {
          const source = await knowledgeRegistry.registerSource({
            officeId,
            type: "upload",
            config: {
              title,
              filename,
              content,
              contentType: "text/markdown",
            },
          });
          sourceId = source.id;
        }
        const report = await knowledgeRegistry.syncForOffice(officeId, sourceId);

        if (report.status !== "healthy") {
          await audit.append({
            officeId,
            caseId: draft.caseId,
            actor,
            type: "kb.sync.failed",
            payload: {
              draftId: draft.id,
              sourceId,
              error: report.error,
            },
          });
          return reply.code(502).send({
            error: "sync_failed",
            draft: next,
            report,
          });
        }

        const syncedAt = report.syncedAt;
        next = await store.updatePolicyDraft(officeId, draftId, {
          status: "synced",
          knowledgeSourceId: sourceId,
          syncedAt,
        });

        await audit.append({
          officeId,
          caseId: draft.caseId,
          actor,
          type: "kb.sync.completed",
          payload: {
            draftId: draft.id,
            sourceId,
            chunks: report.chunks,
            mode: "policy_draft",
          },
        });
        await audit.append({
          officeId,
          caseId: draft.caseId,
          actor,
          type: "kb.draft.synced",
          payload: {
            draftId: draft.id,
            sourceId,
            chunks: report.chunks,
            title,
          },
        });

        // Keep Hire/KB chrome honest about recent sync activity.
        store.kb = {
          ...store.kb,
          chunkCount: Math.max(store.kb.chunkCount, report.chunks),
          syncedAt,
          status: "healthy",
          lastJob: {
            indexed: report.chunks,
            errors: 0,
            durationMs: 100,
          },
        };

        const previewHits = await vectorRetriever.search(officeId, title, {
          k: 1,
        });
        const preview = previewHits[0]
          ? {
              title: previewHits[0].title,
              section: previewHits[0].anchor
                ? `§${previewHits[0].anchor}`
                : "§policy",
              excerpt: previewHits[0].excerpt,
            }
          : {
              title,
              section: "§policy",
              excerpt: body.slice(0, 280),
            };

        return {
          ok: true,
          draft: next,
          source: {
            id: sourceId,
            filename,
            type: "upload",
            status: "healthy" as const,
            chunkCount: report.chunks,
            syncedAt,
            lastJob: {
              indexed: report.chunks,
              errors: 0,
              durationMs: 100,
            },
            previewCitation: preview,
          },
          report,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await audit.append({
          officeId,
          caseId: draft.caseId,
          actor,
          type: "kb.sync.failed",
          payload: { draftId: draft.id, error: message },
        });
        return reply.code(502).send({
          error: "sync_failed",
          message,
          draft: next,
        });
      }
    },
  );
}
