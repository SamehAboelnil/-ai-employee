import "./load-env.js";

/**
 * Worker stub — polls outbox for KB sync / deferred turns.
 * Full loop lands in core-runtime lane; this boots cleanly for M0 local demo.
 */
const pollMs = Number(process.env.WORKER_POLL_MS ?? 5000);

async function tick() {
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      status: "idle",
      note: "outbox worker stub — no jobs yet (Compose Postgres ready for later)",
      databaseUrlSet: Boolean(process.env.DATABASE_URL),
    }),
  );
}

async function main() {
  console.log("AI Employee worker started (Foundation M0 stub)");
  await tick();
  setInterval(() => {
    void tick();
  }, pollMs);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
