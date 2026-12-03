import type { FastifyInstance } from "fastify";
import {
  getPack,
  listPackHireViews,
  toPackHireView,
} from "@ai-employee/foundation-contracts";
import { requireAuth } from "../auth.js";
import { store } from "../store.js";

/**
 * Pack registry routes — hire-safe views only (no systemClients / secrets).
 */
export async function packRoutes(app: FastifyInstance) {
  app.get<{ Params: { officeId: string } }>(
    "/v1/offices/:officeId/packs",
    { preHandler: requireAuth({ permissions: ["employee.read"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      return { packs: listPackHireViews() };
    },
  );

  app.get<{ Params: { officeId: string; packId: string } }>(
    "/v1/offices/:officeId/packs/:packId",
    { preHandler: requireAuth({ permissions: ["employee.read"] }) },
    async (req, reply) => {
      if (req.params.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }
      const pack = getPack(req.params.packId);
      if (!pack || !pack.enabled) {
        return reply.code(404).send({ error: "pack_not_found" });
      }
      return { pack: toPackHireView(pack) };
    },
  );
}
