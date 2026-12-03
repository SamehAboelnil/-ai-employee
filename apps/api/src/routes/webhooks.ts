import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  adapterForProvider,
  headerValue,
} from "@ai-employee/foundation-channels";
import { verifyWebhookSignature } from "@ai-employee/foundation-trust";
import { activity, agent, audit, channels } from "../app-context.js";
import { store } from "../store.js";

type RequestWithRaw = FastifyRequest & { rawBody?: Buffer };

function pickSignature(
  headers: Record<string, string | string[] | undefined>,
): string | undefined {
  return (
    headerValue(headers, "x-twilio-signature") ??
    headerValue(headers, "x-webhook-signature") ??
    headerValue(headers, "x-signature")
  );
}

function pickTimestamp(
  headers: Record<string, string | string[] | undefined>,
): string | undefined {
  return (
    headerValue(headers, "x-twilio-timestamp") ??
    headerValue(headers, "x-webhook-timestamp") ??
    headerValue(headers, "x-signature-timestamp")
  );
}

/**
 * Inbound CPaaS / email webhooks.
 * POST /v1/webhooks/:provider  (twilio | postmark | sms | email)
 * Ack fast; run agent turn in-process for M0 stub.
 */
export async function webhookRoutes(app: FastifyInstance) {
  app.post<{ Params: { provider: string } }>(
    "/v1/webhooks/:provider",
    async (req, reply) => {
      const provider = req.params.provider.toLowerCase();
      const adapter = adapterForProvider(channels, provider);
      if (!adapter || !adapter.parseWebhook) {
        return reply.code(404).send({ error: "unknown_provider" });
      }

      const withRaw = req as RequestWithRaw;
      const raw =
        withRaw.rawBody ??
        Buffer.from(JSON.stringify(req.body ?? {}), "utf8");

      const headers = req.headers as Record<
        string,
        string | string[] | undefined
      >;
      const secret =
        process.env.WEBHOOK_SECRET ??
        process.env.TWILIO_WEBHOOK_SECRET ??
        process.env.POSTMARK_WEBHOOK_SECRET;

      const ok = verifyWebhookSignature({
        raw,
        signature: pickSignature(headers),
        secret,
        timestamp: pickTimestamp(headers),
      });
      if (!ok) {
        return reply.code(401).send({ error: "invalid_signature" });
      }

      let inbound;
      try {
        inbound = await adapter.parseWebhook(raw, headers);
      } catch (err) {
        return reply.code(400).send({
          error: "parse_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
      }

      if (inbound.officeId !== store.demo.officeId) {
        return reply.code(403).send({ error: "office_forbidden" });
      }

      const fresh = store.claimProviderMessage(
        inbound.officeId,
        inbound.provider,
        inbound.providerMessageId,
      );
      if (!fresh) {
        return reply.code(200).send({ ok: true, deduped: true });
      }

      const caseRow = store.getOrCreateCase({
        officeId: inbound.officeId,
        customerRef: inbound.customerRef,
        channel: inbound.channel,
      });

      const isNew = store.listMessages(inbound.officeId, caseRow.id).length === 0;
      if (isNew) {
        await audit.append({
          officeId: inbound.officeId,
          caseId: caseRow.id,
          actor: inbound.customerRef,
          type: "case.opened",
          payload: { channel: inbound.channel, provider: inbound.provider },
        });
      }

      store.addMessage({
        officeId: inbound.officeId,
        caseId: caseRow.id,
        direction: "inbound",
        channel: inbound.channel,
        body: inbound.body,
        actor: inbound.customerRef,
        providerMessageId: inbound.providerMessageId,
      });
      caseRow.lastInbound = inbound.body;

      await audit.append({
        officeId: inbound.officeId,
        caseId: caseRow.id,
        actor: inbound.customerRef,
        type: "message.inbound",
        payload: {
          channel: inbound.channel,
          provider: inbound.provider,
          providerMessageId: inbound.providerMessageId,
        },
      });

      // Ack shape first; turn runs in-process for local stub latency.
      const result = await agent.turn({
        officeId: inbound.officeId,
        caseId: caseRow.id,
        trigger: "inbound",
      });

      const activityEvents = await activity.list(
        inbound.officeId,
        caseRow.id,
        result.turnId,
      );

      return {
        ok: true,
        caseId: caseRow.id,
        turnId: result.turnId,
        outcome: result.outcome,
        activityCount: activityEvents.length,
      };
    },
  );
}
