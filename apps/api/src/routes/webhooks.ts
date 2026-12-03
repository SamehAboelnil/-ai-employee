import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  adapterForProvider,
  headerValue,
} from "@ai-employee/foundation-channels";
import {
  defaultReplayGuard,
  isTwilioSignatureProvider,
  verifyTwilioRequest,
  verifyWebhookSignature,
} from "@ai-employee/foundation-trust";
import { activity, agent, audit, channels, costMeter } from "../app-context.js";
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

function webhookPublicUrl(req: FastifyRequest, provider: string): string {
  const base = (
    process.env.PUBLIC_WEBHOOK_BASE_URL ??
    process.env.PUBLIC_API_BASE_URL ??
    ""
  ).replace(/\/$/, "");
  if (base) return `${base}/v1/webhooks/${provider}`;

  const proto =
    headerValue(req.headers, "x-forwarded-proto") ??
    (req.protocol || "https");
  const host =
    headerValue(req.headers, "x-forwarded-host") ??
    headerValue(req.headers, "host") ??
    "localhost";
  return `${proto}://${host}/v1/webhooks/${provider}`;
}

function asStringParams(body: unknown, raw?: Buffer): Record<string, string> {
  if (body && typeof body === "object" && !Buffer.isBuffer(body)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (v === undefined || v === null) continue;
      out[k] = typeof v === "string" ? v : String(v);
    }
    if (Object.keys(out).length > 0) return out;
  }
  if (raw && raw.length) {
    return Object.fromEntries(new URLSearchParams(raw.toString("utf8")).entries());
  }
  return {};
}

/**
 * Inbound CPaaS / email / WhatsApp webhooks.
 * POST /v1/webhooks/:provider
 *   twilio | postmark | sms | email | ses | twilio-whatsapp | whatsapp
 * TrustPlane: Twilio sig (SMS/WA) or HMAC; ReplayGuard on sig + MessageSid.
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

      const useTwilioSig =
        Boolean(process.env.TWILIO_AUTH_TOKEN?.trim()) &&
        (isTwilioSignatureProvider(provider) ||
          isTwilioSignatureProvider(adapter.provider) ||
          adapter.id === "whatsapp" ||
          adapter.id === "sms");

      const twilioAuth = process.env.TWILIO_AUTH_TOKEN?.trim();
      const signature = pickSignature(headers);
      const timestamp = pickTimestamp(headers);

      if (useTwilioSig && twilioAuth) {
        const params = asStringParams(req.body, withRaw.rawBody);
        const ok = verifyTwilioRequest({
          authToken: twilioAuth,
          signature,
          url: webhookPublicUrl(req, provider),
          params,
          timestamp,
        });
        if (!ok) {
          return reply.code(401).send({ error: "invalid_signature" });
        }
      } else {
        const secret =
          process.env.WEBHOOK_SECRET ??
          process.env.TWILIO_WEBHOOK_SECRET ??
          process.env.POSTMARK_WEBHOOK_SECRET;

        const ok = verifyWebhookSignature({
          raw,
          signature,
          secret,
          timestamp,
        });
        if (!ok) {
          return reply.code(401).send({ error: "invalid_signature" });
        }
      }

      // Short-TTL replay guard on signature (complements messageId dedupe).
      if (signature) {
        const freshSig = defaultReplayGuard.claim(
          `webhook:${provider}:sig:${signature}`,
        );
        if (!freshSig) {
          return reply.code(200).send({ ok: true, replayed: true });
        }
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

      if (inbound.providerMessageId) {
        const freshMsg = defaultReplayGuard.claim(
          `webhook:${provider}:mid:${inbound.officeId}:${inbound.providerMessageId}`,
        );
        if (!freshMsg) {
          return reply.code(200).send({ ok: true, replayed: true });
        }
      }

      const fresh = await store.claimProviderMessage(
        inbound.officeId,
        inbound.provider,
        inbound.providerMessageId,
      );
      if (!fresh) {
        return reply.code(200).send({ ok: true, deduped: true });
      }

      const caseRow = await store.getOrCreateCase({
        officeId: inbound.officeId,
        customerRef: inbound.customerRef,
        channel: inbound.channel,
      });

      const existingMessages = await store.listMessages(
        inbound.officeId,
        caseRow.id,
      );
      const isNew = existingMessages.length === 0;
      if (isNew) {
        await audit.append({
          officeId: inbound.officeId,
          caseId: caseRow.id,
          actor: inbound.customerRef,
          type: "case.opened",
          payload: { channel: inbound.channel, provider: inbound.provider },
        });
      }

      await store.addMessage({
        officeId: inbound.officeId,
        caseId: caseRow.id,
        direction: "inbound",
        channel: inbound.channel,
        body: inbound.body,
        actor: inbound.customerRef,
        provider: inbound.provider,
        providerMessageId: inbound.providerMessageId,
      });
      costMeter.recordMessages(inbound.officeId, 1);
      if (inbound.channel === "sms") {
        costMeter.recordSmsSegments(inbound.officeId, 1);
      }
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
