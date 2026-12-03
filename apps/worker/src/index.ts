import "./load-env.js";
import http from "node:http";
import { createWorkerOutbox, tickOutbox } from "./dispatch.js";

/**
 * Outbox worker — polls/claims due rows and delivers via ChannelAdapters.
 * Retries with backoff; dead-letters after OUTBOX_MAX_ATTEMPTS.
 * Non-channel job types (kb.*, internal_task.*, agent.deferred) are ack'd.
 * Exposes /healthz for Compose/ECS readiness on WORKER_PORT (default 3002).
 */
const pollMs = Number(process.env.WORKER_POLL_MS ?? 2000);
const healthPort = Number(
  process.env.WORKER_PORT ?? process.env.PORT ?? process.env.HEALTH_PORT ?? 3002,
);
const startedAt = new Date().toISOString();
let ticks = 0;
let lastTickAt: string | null = null;
let lastStatus: "idle" | "processed" | "error" = "idle";

function startHealthServer(): http.Server {
  const server = http.createServer((req, res) => {
    const url = req.url?.split("?")[0] ?? "/";
    if (req.method === "GET" && (url === "/healthz" || url === "/readyz")) {
      const body = JSON.stringify({
        ok: true,
        service: "worker",
        startedAt,
        lastTickAt,
        lastStatus,
        ticks,
        databaseUrlSet: Boolean(process.env.DATABASE_URL?.trim()),
        outboxMode:
          process.env.OUTBOX_MODE ??
          (process.env.DATABASE_URL?.trim() ? "postgres" : "memory"),
      });
      res.writeHead(200, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(body);
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "not_found" }));
  });
  server.listen(healthPort, "0.0.0.0", () => {
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        status: "health_listening",
        port: healthPort,
        path: "/healthz",
      }),
    );
  });
  return server;
}

async function main() {
  const store = createWorkerOutbox();
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      msg: "AI Employee worker started (outbox → ChannelAdapters)",
      mode: store.inlineFlush ? "memory" : "postgres",
      databaseUrlSet: Boolean(process.env.DATABASE_URL),
      pollMs,
      healthPort,
    }),
  );
  startHealthServer();

  const tick = async () => {
    ticks += 1;
    lastTickAt = new Date().toISOString();
    try {
      const result = await tickOutbox(store);
      lastStatus = result.claimed === 0 ? "idle" : "processed";
      console.log(
        JSON.stringify({
          at: lastTickAt,
          status: lastStatus,
          ticks,
          ...result,
        }),
      );
    } catch (err) {
      lastStatus = "error";
      console.error(
        JSON.stringify({
          at: lastTickAt,
          status: "error",
          ticks,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  };

  await tick();
  setInterval(() => {
    void tick();
  }, pollMs);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
