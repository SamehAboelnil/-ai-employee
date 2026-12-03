# WhatsApp BSP spike (M0 parallel research)

**Does not block M0 exit.** SMS + email + portal remain sufficient.

## Verdict

| Item | Choice |
| --- | --- |
| **Provider** | **Twilio WhatsApp** (first path) |
| **Runner-up** | 360dialog (native Meta Cloud API) |
| **Defer for WA API** | MessageMedia / Sinch Engage (strong AU SMS optics; weaker thin-adapter fit) |
| **Defer for SaaS** | Meta Cloud API direct (OK for one demo number; poor multi-tenant without Tech Provider) |
| **Sandbox ETA** | Same day (hours) via Twilio Sandbox / Try WhatsApp |
| **Production number ETA** | ~1–10 business days (Meta verification–bound) |

Full decision matrix, COGS, Meta policy risks, and Hire↔env mapping: Project store doc `docs/ai-employee-whatsapp-bsp-spike.md` (coordinator Context).

## Current code

- `packages/foundation-channels/src/whatsapp.ts` — `WhatsAppChannelAdapter` with Twilio `parseWebhook` (form-urlencoded + JSON) and `send` (Messages API when sandbox/live + credentials).
- Webhook: `POST /v1/webhooks/twilio-whatsapp` (also `/v1/webhooks/whatsapp`). Twilio signature verified when `TWILIO_AUTH_TOKEN` is set (`PUBLIC_WEBHOOK_BASE_URL` for the signed URL).
- Portal Hire — **WhatsApp (spike)** / `stub` without credentials; **WhatsApp (sandbox)** when `TWILIO_*` present; **connected** only if `WHATSAPP_MODE=live`.
- Local tunnel steps: [docs/local-dev.md](local-dev.md) §E.

## Env (all optional — unset keeps stub)

See `.env.example`.

| Variable | Purpose |
| --- | --- |
| `WHATSAPP_MODE` | `stub` (default) \| `sandbox` \| `live` |
| `WHATSAPP_PROVIDER` | `twilio-whatsapp` (recommended) \| `360dialog` \| `meta` |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | Twilio REST (unset → stub) |
| `TWILIO_WHATSAPP_FROM` | e.g. `whatsapp:+14155238886` sandbox |
| `PUBLIC_WEBHOOK_BASE_URL` | HTTPS origin Twilio POSTs to (ngrok/cloudflared) |
| `TWILIO_WEBHOOK_SECRET` / `WEBHOOK_SECRET` | Generic HMAC for non-Twilio-WA providers |

## Engineering status (Twilio sandbox)

1. ~~Parse Twilio-shaped webhook → `InboundEvent` `channel: "whatsapp"`~~
2. ~~`send` via Twilio Messages API when mode sandbox/live **and** SID/token/from set~~
3. ~~Provider slug `twilio-whatsapp` (no collision with SMS `twilio`)~~
4. ~~`webhook-shape.test.ts` WA fixtures + mocked fetch — no network~~
5. ~~Hire status: `stub` → `sandbox` → `connected` after server-side secret check~~

**Out of scope:** Property/PMS, Embedded Signup UI, media/templates UI, claiming production WA in marketing copy.

## Meta policy (short)

User-initiated FAQ first; disclose AI; utility templates only for business-initiated; expect verification delay; model COGS with paid service messages (Meta Oct 2026 pricing changes).
