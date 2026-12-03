import assert from "node:assert/strict";
import { PortalChannelAdapter } from "@ai-employee/foundation-channels";
import { dispatchOutboxJob } from "@ai-employee/foundation-channels";
import {
  MemoryOutboxStore,
  processDueOutbox,
} from "@ai-employee/foundation-db";

const OFFICE = "11111111-1111-4111-8111-111111111111";

async function main() {
  const store = new MemoryOutboxStore();
  const portal = new PortalChannelAdapter();
  const channels = { portal };

  await store.enqueue({
    officeId: OFFICE,
    type: "channel.send",
    idempotencyKey: "worker-test-1",
    payload: {
      channel: "portal",
      to: "maya",
      message: { body: "Hours are 9–5" },
      caseId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      messageId: "msg-1",
    },
  });

  const result = await processDueOutbox(store, async (job) => {
    await dispatchOutboxJob(channels, job);
  });
  assert.equal(result.sent, 1);
  const drained = portal.drain();
  assert.equal(drained.length, 1);
  assert.equal(drained[0]?.message.body, "Hours are 9–5");

  // Idempotent re-enqueue does not double-deliver
  await store.enqueue({
    officeId: OFFICE,
    type: "channel.send",
    idempotencyKey: "worker-test-1",
    payload: {
      channel: "portal",
      to: "maya",
      message: { body: "Hours are 9–5" },
    },
  });
  const again = await processDueOutbox(store, async (job) => {
    await dispatchOutboxJob(channels, job);
  });
  assert.equal(again.claimed, 0);
  assert.equal(portal.drain().length, 0);

  console.log("worker outbox loop test OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
