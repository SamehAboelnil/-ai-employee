import {
  createChannelRegistry,
  dispatchOutboxJob,
} from "@ai-employee/foundation-channels";
import {
  createOutboxStore,
  processDueOutbox,
  type OutboxStore,
} from "@ai-employee/foundation-db";

const demoOfficeId =
  process.env.DEMO_OFFICE_ID ?? "11111111-1111-4111-8111-111111111111";

export function createWorkerOutbox(): OutboxStore {
  // Worker always prefers postgres when OUTBOX_MODE is unset but DATABASE_URL is set,
  // so Compose `pnpm dev:worker` delivers durable rows without extra env.
  const mode =
    process.env.OUTBOX_MODE ??
    (process.env.DATABASE_URL ? "postgres" : "memory");
  return createOutboxStore({
    mode: mode === "postgres" ? "postgres" : "memory",
  });
}

export function createWorkerChannels() {
  return createChannelRegistry({ defaultOfficeId: demoOfficeId });
}

export async function tickOutbox(store: OutboxStore) {
  const channels = createWorkerChannels();
  const maxAttempts = Number(process.env.OUTBOX_MAX_ATTEMPTS ?? 8);
  const limit = Number(process.env.OUTBOX_BATCH_SIZE ?? 10);
  return processDueOutbox(
    store,
    async (job) => {
      const result = await dispatchOutboxJob(channels, job);
      if (result.skipped) {
        console.log(
          JSON.stringify({
            at: new Date().toISOString(),
            jobId: job.id,
            type: job.type,
            skipped: true,
            detail: result.detail,
          }),
        );
      }
    },
    { limit, maxAttempts },
  );
}
