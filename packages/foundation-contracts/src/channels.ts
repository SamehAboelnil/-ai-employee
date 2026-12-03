import { z } from "zod";

export const ChannelTypeSchema = z.enum([
  "whatsapp",
  "sms",
  "email",
  "portal",
]);
export type ChannelType = z.infer<typeof ChannelTypeSchema>;

export const InboundEventSchema = z.object({
  officeId: z.string().uuid(),
  channel: ChannelTypeSchema,
  provider: z.string().min(1),
  providerMessageId: z.string().min(1).optional(),
  customerRef: z.string().min(1),
  body: z.string(),
  receivedAt: z.string().datetime().optional(),
  meta: z.record(z.unknown()).optional(),
});
export type InboundEvent = z.infer<typeof InboundEventSchema>;

export const OutboundMessageSchema = z.object({
  body: z.string().min(1),
  citations: z
    .array(
      z.object({
        chunkId: z.string(),
        title: z.string(),
        anchor: z.string().optional(),
        url: z.string().optional(),
        excerpt: z.string().optional(),
      }),
    )
    .optional(),
  meta: z.record(z.unknown()).optional(),
});
export type OutboundMessage = z.infer<typeof OutboundMessageSchema>;

export const SendResultSchema = z.object({
  ok: z.boolean(),
  providerMessageId: z.string().optional(),
  error: z.string().optional(),
});
export type SendResult = z.infer<typeof SendResultSchema>;
