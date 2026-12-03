import { z } from "zod";
import { ChannelTypeSchema, OutboundMessageSchema } from "./channels.js";

/** Durable outbox job kinds the worker understands in M0. */
export const OutboxJobTypeSchema = z.enum([
  "channel.send",
  "kb.sync",
  "agent.deferred",
]);
export type OutboxJobType = z.infer<typeof OutboxJobTypeSchema>;

export const OutboxStatusSchema = z.enum([
  "pending",
  "processing",
  "sent",
  "dead",
]);
export type OutboxStatus = z.infer<typeof OutboxStatusSchema>;

/** Payload for `channel.send` — worker delivers via ChannelAdapter. */
export const ChannelSendPayloadSchema = z.object({
  channel: ChannelTypeSchema,
  to: z.string().min(1),
  message: OutboundMessageSchema,
  caseId: z.string().uuid().optional(),
  messageId: z.string().min(1).optional(),
  actor: z.string().min(1).optional(),
});
export type ChannelSendPayload = z.infer<typeof ChannelSendPayloadSchema>;

export const OutboxEnqueueSchema = z.object({
  officeId: z.string().uuid(),
  type: OutboxJobTypeSchema,
  payload: z.record(z.unknown()),
  idempotencyKey: z.string().min(1).max(512),
  /** Optional schedule; defaults to now. */
  nextAt: z.string().datetime().optional(),
});
export type OutboxEnqueueInput = z.infer<typeof OutboxEnqueueSchema>;
