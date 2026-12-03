import {
  ChannelSendPayloadSchema,
  type ChannelSendPayload,
} from "@ai-employee/foundation-contracts";
import type { ChannelAdapter, ChannelRegistry } from "./adapter.js";

export type OutboxJobLike = {
  id: string;
  officeId: string;
  type: string;
  payloadJson: Record<string, unknown>;
};

/**
 * Deliver one outbox job. `channel.send` goes through ChannelAdapters;
 * other M0 types are acknowledged no-ops so the worker can drain them safely.
 */
export async function dispatchOutboxJob(
  registry: ChannelRegistry,
  job: OutboxJobLike,
): Promise<{ ok: boolean; skipped?: boolean; detail?: string }> {
  if (job.type === "channel.send") {
    const parsed = ChannelSendPayloadSchema.safeParse(job.payloadJson);
    if (!parsed.success) {
      throw new Error(
        `invalid channel.send payload: ${parsed.error.message}`,
      );
    }
    return deliverChannelSend(registry, job.officeId, parsed.data);
  }

  if (
    job.type === "kb.sync" ||
    job.type === "kb.fixture.synced" ||
    job.type === "agent.deferred" ||
    job.type === "internal_task.created" ||
    job.type.startsWith("kb.") ||
    job.type.startsWith("internal_task.")
  ) {
    // Handlers land in later lanes; ack so pending rows do not block the poller.
    return {
      ok: true,
      skipped: true,
      detail: `${job.type} stub — no-op in M0 outbox worker`,
    };
  }

  throw new Error(`unknown_outbox_type:${job.type}`);
}

export async function deliverChannelSend(
  registry: ChannelRegistry,
  officeId: string,
  payload: ChannelSendPayload,
): Promise<{ ok: boolean; detail?: string }> {
  const adapter: ChannelAdapter | undefined =
    registry[payload.channel] ?? registry.portal;
  if (!adapter) {
    throw new Error(`no_channel_adapter:${payload.channel}`);
  }
  const result = await adapter.send(officeId, payload.to, payload.message);
  if (!result.ok) {
    throw new Error(result.error ?? `channel_send_failed:${payload.channel}`);
  }
  return {
    ok: true,
    detail: result.providerMessageId
      ? `providerMessageId=${result.providerMessageId}`
      : undefined,
  };
}
