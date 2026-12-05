import "./load-env.js";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { initAppContext, persistenceMode } from "./app-context.js";
import { agentToolsRoutes } from "./routes/agent-tools.js";
import { chatRoutes } from "./routes/chat.js";
import { knowledgeRoutes } from "./routes/knowledge.js";
import { officeRoutes } from "./routes/office.js";
import { packRoutes } from "./routes/packs.js";
import { policyDraftRoutes } from "./routes/policy-drafts.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { workflowRoutes } from "./routes/workflows.js";
import { store } from "./store.js";

const port = Number(process.env.API_PORT ?? process.env.PORT ?? 3001);
const host = process.env.API_HOST ?? "0.0.0.0";

async function main() {
  await initAppContext();

  const app = Fastify({
    logger: true,
    // Keep raw body available for webhook HMAC (JSON still parsed).
  });
  await app.register(cors, { origin: true });

  // Capture raw body for signature verify on webhook routes.
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (req, body, done) => {
      try {
        const raw = body as Buffer;
        (req as { rawBody?: Buffer }).rawBody = raw;
        const json = raw.length ? JSON.parse(raw.toString("utf8")) : {};
        done(null, json);
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  // Twilio WhatsApp (and SMS) deliver application/x-www-form-urlencoded.
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "buffer" },
    (req, body, done) => {
      try {
        const raw = body as Buffer;
        (req as { rawBody?: Buffer }).rawBody = raw;
        const params = new URLSearchParams(raw.toString("utf8"));
        done(null, Object.fromEntries(params.entries()));
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  await app.register(chatRoutes);
  await app.register(officeRoutes);
  await app.register(packRoutes);
  await app.register(agentToolsRoutes);
  await app.register(webhookRoutes);
  await app.register(knowledgeRoutes);
  await app.register(policyDraftRoutes);
  await app.register(workflowRoutes);

  await app.listen({ port, host });
  app.log.info(
    {
      officeId: store.demo.officeId,
      employee: store.demo.employeeName,
      persistence: persistenceMode,
      kbMode: process.env.KB_MODE ?? "fixture",
      kbStore: process.env.KB_STORE ?? "memory",
      llmMode: process.env.LLM_MODE ?? "mock",
      databaseUrlSet: Boolean(process.env.DATABASE_URL?.trim()),
    },
    "AI Employee API ready (Foundation M0 local)",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
