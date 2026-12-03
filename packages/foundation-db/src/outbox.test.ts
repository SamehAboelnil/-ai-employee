import assert from "node:assert/strict";
import {
  MemoryOutboxStore,
  outboxBackoffMs,
  processDueOutbox,
} from "./outbox.js";

const OFFICE = "11111111-1111-4111-8111-111111111111";

async function main() {
  const store = new MemoryOutboxStore();

  const first = await store.enqueue({
    officeId: OFFICE,
    type: "channel.send",
    payload: {
      channel: "portal",
      to: "customer-1",
      message: { body: "hello" },
    },
    idempotencyKey: "msg-1",
  });
  assert.equal(first.created, true);

  const dup = await store.enqueue({
    officeId: OFFICE,
    type: "channel.send",
    payload: {
      channel: "portal",
      to: "customer-1",
      message: { body: "hello again" },
    },
    idempotencyKey: "msg-1",
  });
  assert.equal(dup.created, false);
  assert.equal(dup.id, first.id);

  let handled = 0;
  const once = await processDueOutbox(store, async (job) => {
    assert.equal(job.type, "channel.send");
    assert.equal(job.idempotencyKey, "msg-1");
    handled += 1;
  });
  assert.equal(once.claimed, 1);
  assert.equal(once.sent, 1);
  assert.equal(handled, 1);

  const idle = await processDueOutbox(store, async () => {
    throw new Error("should not run");
  });
  assert.equal(idle.claimed, 0);

  const failJob = await store.enqueue({
    officeId: OFFICE,
    type: "channel.send",
    payload: { channel: "sms", to: "+614", message: { body: "x" } },
    idempotencyKey: "msg-fail",
  });

  // Attempt 1 → retry
  const retry = await processDueOutbox(
    store,
    async () => {
      throw new Error("boom");
    },
    { maxAttempts: 2 },
  );
  assert.equal(retry.failed, 1);
  const afterRetry = await store.getByIdempotencyKey(OFFICE, "msg-fail");
  assert.equal(afterRetry?.status, "pending");
  assert.equal(afterRetry?.id, failJob.id);

  // Force due for second attempt → dead (maxAttempts=2)
  const pending = store.dump().find((r) => r.id === failJob.id);
  assert.ok(pending);
  pending.nextAt = new Date(0);

  const deadRun = await processDueOutbox(
    store,
    async () => {
      throw new Error("boom");
    },
    { maxAttempts: 2 },
  );
  assert.equal(deadRun.dead, 1);
  const dead = await store.getByIdempotencyKey(OFFICE, "msg-fail");
  assert.equal(dead?.status, "dead");
  assert.equal((dead?.payloadJson as { lastError?: string }).lastError, "boom");

  assert.ok(outboxBackoffMs(1) >= 2000);
  assert.ok(outboxBackoffMs(20) <= 300_000);

  console.log("outbox memory store tests OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
