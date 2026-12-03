import {
  dispatchOutboxJob,
  type ChannelRegistry,
} from "@ai-employee/foundation-channels";
import type { ChannelSendPayload } from "@ai-employee/foundation-contracts";
import {
  createDb,
  createOutboxStore,
  ensureDemoOfficeSeed,
  processDueOutbox,
  type OutboxStore,
} from "@ai-employee/foundation-db";
import { store } from "./store.js";

export const outboxStore: OutboxStore = createOutboxStore();

let ensuredOffice = false;

/** Ensure demo tenant/office exist when enqueuing into Postgres outbox (FK). */
export async function ensureOutboxOffice(): Promise<void> {
  if (outboxStore.inlineFlush) return;
  if (ensuredOffice) return;
  await ensureDemoOfficeSeed(createDb(), {
    tenantId: store.demo.tenantId,
    officeId: store.demo.officeId,
    employeeId: store.demo.employeeId,
    employeeName: store.demo.employeeName,
  });
  ensuredOffice = true;
}

export async function enqueueChannelSend(args: {
  officeId: string;
  channels: ChannelRegistry;
  payload: ChannelSendPayload;
  idempotencyKey: string;
}): Promise<{ id: string; created: boolean }> {
  await ensureOutboxOffice();
  const result = await outboxStore.enqueue({
    officeId: args.officeId,
    type: "channel.send",
    payload: args.payload,
    idempotencyKey: args.idempotencyKey,
  });

  // Memory/CI: deliver in-process so portal/SMS stubs work without a worker.
  if (outboxStore.inlineFlush) {
    await processDueOutbox(outboxStore, async (job) => {
      await dispatchOutboxJob(args.channels, job);
    });
  }

  return { id: result.id, created: result.created };
}
