import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { agent, audit } from "../app-context.js";
import { store } from "../store.js";

const InvokeBodySchema = z.object({
  tool: z.string().min(1),
  input: z.record(z.unknown()).default({}),
  caseId: z.string().uuid().optional(),
});

/**
 * Ops/admin introspection + local smoke: list/bind hired pack tools on ToolBus,
 * and invoke a pack tool against the mock SOR runtime.
 * Tool names come from the request / registry — this file never hardcodes
 * vertical domain terms (keeps check:forbidden green).
 */
export async function agentToolsRoutes(app: FastifyInstance) {
  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/agent/tools",
    { preHandler: requireAuth({ permissions: ["employee.read"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const bound = await agent.bindPackToolsForOffice(req.params.officeId);
      return {
        packId: bound.packId,
        foundation: bound.foundation,
        pack: bound.pack,
        employeePackId: store.employee.packId,
      };
    },
  );

  app.post<{ Params: { officeId: string }; Body: unknown }>(
    "/v1/offices/:officeId/agent/tools/invoke",
    { preHandler: requireAuth({ permissions: ["employee.write"] }) },
    async (req, reply) => {
      const officeId = req.params.officeId;
      if (officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const parsed = InvokeBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "invalid_body", details: parsed.error.flatten() });
      }

      const bound = await agent.bindPackToolsForOffice(officeId);
      if (!bound.packId) {
        return reply.code(409).send({ error: "no_pack_hired" });
      }
      if (!bound.pack.includes(parsed.data.tool)) {
        return reply.code(404).send({
          error: "pack_tool_not_found",
          packId: bound.packId,
          available: bound.pack,
        });
      }

      const turnId = cryptoRandom();
      agent.tools.setHooks({
        audit,
        ctx: {
          officeId,
          caseId: parsed.data.caseId,
          turnId,
          actor: "employee",
        },
      });

      try {
        const result = await agent.tools.invoke(
          parsed.data.tool,
          parsed.data.input,
        );
        return {
          ok: true,
          packId: bound.packId,
          tool: parsed.data.tool,
          result,
        };
      } catch (err) {
        return reply.code(400).send({
          error: "pack_tool_failed",
          tool: parsed.data.tool,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );
}

function cryptoRandom(): string {
  return globalThis.crypto.randomUUID();
}
