import Fastify from "fastify";
import cors from "@fastify/cors";
import { chatRoutes } from "./routes/chat.js";
import { store } from "./store.js";

const port = Number(process.env.API_PORT ?? 3001);
const host = process.env.API_HOST ?? "0.0.0.0";

async function main() {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(chatRoutes);

  await app.listen({ port, host });
  app.log.info(
    {
      officeId: store.demo.officeId,
      employee: store.demo.employeeName,
    },
    "AI Employee API ready (Foundation M0 vertical slice)",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
