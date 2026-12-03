import "./load-env.js";
import http from "node:http";
import {
  claimOutboxBatch,
  completeOutbox,
  createDb,
  failOutbox,
  type Db,
} from "@ai-employee/foundation-db";

/**
 * Worker — polls Postgres outbox for KB sync / deferred turns / internal tasks.
 * When DATABASE_URL is unset, idles (matches API in-memory fallback).
 * Exposes /healthz for Compose/ECS readiness on WORKER_PORT (default 3002).
 */
const pollMs = Number(process.env.WORKER_POLL_MS ?? 5000);
const healthPort = Number(
  process.env.WORKER_PORT ?? process.env.HEALTH_PORT ?? 3002,
);
const startedAt = new Date().toISOString();
let ticks = 0;
let lastTickAt: string | null = null;
let lastStatus: "idle" | "processed" = "idle";

let db: Db | null = null;

function getDb(): Db | null {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) return null;
  if (!db) db = createDb(databaseUrl);
  return db;
}

async function tick(): Promise<void> {
  ticks += 1;
  lastTickAt = new Date().toISOString();
  const client = getDb();
  if (!client) {
    lastStatus = "idle";
    console.log(
      JSON.stringify({
        at: lastTickAt,
        status: "idle",
        note: "DATABASE_URL unset — outbox poll skipped (memory runtime)",
        databaseUrlSet: false,
        ticks,
      }),
    );
    return;
  }

  const claimed = await claimOutboxBatch(client, 10);
  for (const job of claimed) {
    try {
      // M0: acknowledge job types; KB sync still runs in-process on API for now.
      console.log(
        JSON.stringify({
          at: new Date().toISOString(),
          status: "processed",
          outboxId: job.id,
          type: job.type,
          officeId: job.officeId,
          attempts: job.attempts,
        }),
      );
      await completeOutbox(client, job.id);
      lastStatus = "processed";
    } catch (err) {
      console.error("outbox job failed", job.id, err);
      await failOutbox(client, job.id, { retryInMs: 15_000 });
    }
  }
  if (claimed.length === 0) {
    lastStatus = "idle";
    console.log(
      JSON.stringify({
        at: lastTickAt,
        status: "idle",
        note: "outbox empty",
        databaseUrlSet: true,
        ticks,
      }),
    );
  }
}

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
  console.log("AI Employee worker started (Foundation M0 outbox poller)");
  startHealthServer();
  await tick();
  setInterval(() => {
    void tick();
  }, pollMs);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
