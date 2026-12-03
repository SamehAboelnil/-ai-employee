import "./load-env.js";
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
 */
const pollMs = Number(process.env.WORKER_POLL_MS ?? 5000);

let db: Db | null = null;

function getDb(): Db | null {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) return null;
  if (!db) db = createDb(databaseUrl);
  return db;
}

async function tick(): Promise<void> {
  const client = getDb();
  if (!client) {
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        status: "idle",
        note: "DATABASE_URL unset — outbox poll skipped (memory runtime)",
        databaseUrlSet: false,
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
    } catch (err) {
      console.error("outbox job failed", job.id, err);
      await failOutbox(client, job.id, { retryInMs: 15_000 });
    }
  }
  if (claimed.length === 0) {
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        status: "idle",
        note: "outbox empty",
        databaseUrlSet: true,
      }),
    );
  }
}

async function main() {
  console.log("AI Employee worker started (Foundation M0 outbox poller)");
  await tick();
  setInterval(() => {
    void tick();
  }, pollMs);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
