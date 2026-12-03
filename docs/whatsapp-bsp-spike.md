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

## Current code (stub only)

- `packages/foundation-channels/src/whatsapp.ts` — `WhatsAppChannelAdapter` returns `whatsapp_spike_not_wired`; parse throws.
- Portal Hire — row **WhatsApp (spike)** → status `stub`.
- **Do not** treat Hire connect as a live WhatsApp number. No credentials ⇒ no live WA.

## Env placeholders (all optional)

See `.env.example`. Defaults keep the adapter in **stub** mode.

| Variable | Purpose |
| --- | --- |
| `WHATSAPP_MODE` | `stub` (default) \| `sandbox` \| `live` |
| `WHATSAPP_PROVIDER` | `twilio-whatsapp` (recommended) \| `360dialog` \| `meta` |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | Twilio REST (unset locally) |
| `TWILIO_WHATSAPP_FROM` | e.g. `whatsapp:+14155238886` sandbox |
| `TWILIO_WEBHOOK_SECRET` / `WEBHOOK_SECRET` | Inbound signature verify |

## Minimal engineering plan (Twilio)

1. Parse Twilio-shaped webhook (`MessageSid`, `From`, `To`, `Body`, optional `OfficeId`) → `InboundEvent` with `channel: "whatsapp"`.
2. `send` via Twilio Messages API only when `WHATSAPP_MODE=sandbox|live` **and** SID/token/from are set; otherwise keep stub error/ok policy explicit.
3. Register provider slug `twilio-whatsapp` (avoid colliding with SMS `provider: "twilio"`).
4. Extend `webhook-shape.test.ts` with a WA fixture — no network.
5. Hire status: `stub` → `sandbox` → `connected` only after server-side secret check.

**Out of scope:** Property/PMS, Embedded Signup UI, media/templates UI, claiming production WA in copy.

## Meta policy (short)

User-initiated FAQ first; disclose AI; utility templates only for business-initiated; expect verification delay; model COGS with paid service messages (Meta Oct 2026 pricing changes).
