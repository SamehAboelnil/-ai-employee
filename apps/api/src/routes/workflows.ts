import type { FastifyInstance } from "fastify";
import {
  CreateOfficeWorkflowSchema,
  UpdateOfficeWorkflowSchema,
} from "@ai-employee/foundation-contracts";
import { listWorkflowTemplates } from "@ai-employee/packs-boot";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { audit } from "../app-context.js";
import { store } from "../store.js";
import { workflowFromTemplate } from "../workflow-seed.js";

function assertOffice(officeId: string): boolean {
  return officeId === store.demo.officeId;
}

const CreateFromTemplateSchema = z.object({
  templateKey: z.string().min(1).max(120),
  enabled: z.boolean().optional(),
  name: z.string().min(1).max(120).optional(),
});

/**
 * Office-bound configurable workflows — Admin/Ops CRUD + template catalog.
 * Runtime match happens in GenericAgent (ToolBus / HITL only).
 */
export async function workflowRoutes(app: FastifyInstance) {
  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/workflows/templates",
    { preHandler: requireAuth({ permissions: ["workflow.read"] }) },
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      return { templates: listWorkflowTemplates() };
    },
  );

  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/workflows",
    { preHandler: requireAuth({ permissions: ["workflow.read"] }) },
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const workflows = await store.listWorkflows(req.params.officeId);
      return { workflows };
    },
  );

  app.get<{ Params: { officeId: string; workflowId: string } }>(
    "/v1/offices/:officeId/workflows/:workflowId",
    { preHandler: requireAuth({ permissions: ["workflow.read"] }) },
    async (req, reply) => {
      if (!assertOffice(req.params.officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const workflow = await store.getWorkflow(
        req.params.officeId,
        req.params.workflowId,
      );
      if (!workflow) return reply.code(404).send({ error: "not_found" });
      return { workflow };
    },
  );

  app.post<{ Params: { officeId: string }; Body: unknown }>(
    "/v1/offices/:officeId/workflows",
    { preHandler: requireAuth({ permissions: ["workflow.write"] }) },
    async (req, reply) => {
      const { officeId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const fromTemplate = CreateFromTemplateSchema.safeParse(req.body);
      if (fromTemplate.success) {
        const template = listWorkflowTemplates().find(
          (t) => t.key === fromTemplate.data.templateKey,
        );
        if (!template) {
          return reply.code(404).send({ error: "unknown_template" });
        }
        const create = workflowFromTemplate(template, {
          enabled: fromTemplate.data.enabled,
        });
        if (fromTemplate.data.name) create.name = fromTemplate.data.name;
        const workflow = await store.createWorkflow(officeId, create);
        await audit.append({
          officeId,
          actor: "office-admin",
          type: "workflow.created",
          payload: {
            workflowId: workflow.id,
            templateKey: template.key,
            name: workflow.name,
          },
        });
        return reply.code(201).send({ ok: true, workflow });
      }

      const parsed = CreateOfficeWorkflowSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      const workflow = await store.createWorkflow(officeId, parsed.data);
      await audit.append({
        officeId,
        actor: "office-admin",
        type: "workflow.created",
        payload: {
          workflowId: workflow.id,
          name: workflow.name,
          templateKey: workflow.templateKey,
        },
      });
      return reply.code(201).send({ ok: true, workflow });
    },
  );

  app.patch<{
    Params: { officeId: string; workflowId: string };
    Body: unknown;
  }>(
    "/v1/offices/:officeId/workflows/:workflowId",
    { preHandler: requireAuth({ permissions: ["workflow.write"] }) },
    async (req, reply) => {
      const { officeId, workflowId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const parsed = UpdateOfficeWorkflowSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      const workflow = await store.updateWorkflow(
        officeId,
        workflowId,
        parsed.data,
      );
      if (!workflow) return reply.code(404).send({ error: "not_found" });
      await audit.append({
        officeId,
        actor: "office-admin",
        type: "workflow.updated",
        payload: { workflowId, patch: Object.keys(parsed.data) },
      });
      return { ok: true, workflow };
    },
  );

  app.post<{ Params: { officeId: string; workflowId: string } }>(
    "/v1/offices/:officeId/workflows/:workflowId/enable",
    { preHandler: requireAuth({ permissions: ["workflow.write"] }) },
    async (req, reply) => {
      const { officeId, workflowId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const workflow = await store.updateWorkflow(officeId, workflowId, {
        enabled: true,
      });
      if (!workflow) return reply.code(404).send({ error: "not_found" });
      await audit.append({
        officeId,
        actor: "office-admin",
        type: "workflow.enabled",
        payload: { workflowId },
      });
      return { ok: true, workflow };
    },
  );

  app.post<{ Params: { officeId: string; workflowId: string } }>(
    "/v1/offices/:officeId/workflows/:workflowId/disable",
    { preHandler: requireAuth({ permissions: ["workflow.write"] }) },
    async (req, reply) => {
      const { officeId, workflowId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const workflow = await store.updateWorkflow(officeId, workflowId, {
        enabled: false,
      });
      if (!workflow) return reply.code(404).send({ error: "not_found" });
      await audit.append({
        officeId,
        actor: "office-admin",
        type: "workflow.disabled",
        payload: { workflowId },
      });
      return { ok: true, workflow };
    },
  );

  app.delete<{ Params: { officeId: string; workflowId: string } }>(
    "/v1/offices/:officeId/workflows/:workflowId",
    { preHandler: requireAuth({ permissions: ["workflow.write"] }) },
    async (req, reply) => {
      const { officeId, workflowId } = req.params;
      if (!assertOffice(officeId)) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const ok = await store.deleteWorkflow(officeId, workflowId);
      if (!ok) return reply.code(404).send({ error: "not_found" });
      await audit.append({
        officeId,
        actor: "office-admin",
        type: "workflow.deleted",
        payload: { workflowId },
      });
      return { ok: true };
    },
  );
}
