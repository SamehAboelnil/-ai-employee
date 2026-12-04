# TrustPlane + NFR (Foundation M0)

Local-first controls that advance trust **without live AWS**. Compose + mock LLM stay the default path. No Property/PMS concepts.

## AU residency defaults

| Surface | Default region / location |
| --- | --- |
| API / worker host (staging target) | AWS `ap-southeast-2` (Sydney) |
| Postgres + pgvector | RDS / Compose in Sydney story |
| Object store | S3 `ap-southeast-2` (local: S3 mock) |
| Embeddings + Bedrock Claude | `BEDROCK_REGION=ap-southeast-2` |
| Non-AU LLM fallback | **Off** (`LLM_ALLOW_NON_AU_FALLBACK=false`) |

Env anchors: `AWS_REGION`, `BEDROCK_REGION`, `S3_REGION` — all default `ap-southeast-2` in `.env.example`.

## Env / secret naming

| Name | Purpose | Local | Staging |
| --- | --- | --- | --- |
| `DATABASE_URL` | Postgres | Compose | Secrets Manager / SSM |
| `WEBHOOK_SECRET` | HMAC for Postmark / generic webhooks | `.env` optional | SM |
| `TWILIO_AUTH_TOKEN` | Twilio request signature (SMS + WA) | unset = skip verify | SM |
| `TWILIO_ACCOUNT_SID` / `TWILIO_SMS_FROM` / `TWILIO_WHATSAPP_FROM` | Send path | stub when unset | SM |
| `TWILIO_WEBHOOK_SECRET` | Alt HMAC if not using Twilio sig | optional | SM |
| `POSTMARK_WEBHOOK_SECRET` | Email webhook HMAC | optional | SM |
| `POSTMARK_SERVER_TOKEN` | Postmark send (not wired yet) | unset | SM |
| `SMTP_HOST` / `SMTP_PORT` / `EMAIL_FROM` | Local Mailpit outbound | Compose `:1025` | n/a locally |
| `PUBLIC_WEBHOOK_BASE_URL` | Absolute URL Twilio signed | ngrok for sandbox | ALB HTTPS |
| `ANTHROPIC_API_KEY` | Non-AU fallback only | never required | SM + flag |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | Local S3 mock | test/test | IAM role in AWS |
| `CONFLUENCE_BASE_URL` / `CONFLUENCE_EMAIL` / `CONFLUENCE_API_TOKEN` | Confluence Cloud REST | unset + `CONFLUENCE_MODE=mock` | SM office or shared |
| `GOOGLE_SERVICE_ACCOUNT_*` / `GOOGLE_OAUTH_*` | Google Drive sync (prefer service account) | unset + `GOOGLE_DRIVE_MODE=mock` | SM office or shared |

Canonical constants live in `@ai-employee/foundation-trust` (`SECRET_ENV_NAMES`, `readSecretEnv`). Suggested SM prefixes: `ai-employee/shared/…`, `ai-employee/office/<officeId>/…` (Confluence: `…/confluence`; Drive: `…/google_drive`).

**Rules:** never put secrets in Case JSON, prompts, or audit payloads. Compose stays `.env`; AWS injects the **same names**.

## Webhook verify + replay window

- **Twilio** (`twilio`, `sms`, `twilio-whatsapp`, `whatsapp`): `verifyTwilioRequest` when `TWILIO_AUTH_TOKEN` set; optional `X-Twilio-Timestamp` skew (`isWithinReplayWindow`, default 300s).
- **HMAC** (Postmark / generic): `verifyWebhookSignature` + timestamp headers.
- **ReplayGuard**: short-TTL in-memory claim on signature and `providerMessageId` (complements durable `(officeId, provider, messageId)` dedupe).
- Local unsigned inject still works when secrets/tokens are unset (see `docs/local-dev.md`).

## LLM redaction hooks

Wired in every `LlmGateway` implementation (mock / Bedrock / Anthropic):

| Hook | When | Behaviour |
| --- | --- | --- |
| `redactForLlmInput` | Before model / embed | Secrets + rough PII (email, AU/E.164 phone, card-ish, spaced TFN) |
| `redactForLlmOutput` | After model | Secrets by default; PII opt-in for audit/export |

## Inbound prep (prompt-injection resistance)

Deterministic TrustPlane helpers — **not** a second “security agent”:

| Helper | When | Behaviour |
| --- | --- | --- |
| `prepareInboundForLlm` | `GenericAgent.turn` before retrieve / LLM | Trim, strip C0 controls, length-cap (`DEFAULT_INBOUND_MAX_CHARS`), heuristic jailbreak **signals** for audit |
| `wrapInboundForLlm` / `llmUserContent` | Every LLM `role:user` message | Instruction-boundary markers (`<<<CUSTOMER_MESSAGE>>>` … `<<<END_CUSTOMER_MESSAGE>>>`) |
| `withInboundSystemGuard` | System prompts that accompany user content | Soft “treat delimited text as data” guard |

Real brakes remain: **ToolBus allowlists + Zod**, **cite-or-refuse**, budgets, HITL, webhook verify. Adversarial cases live under `evals/grounding` (jailbreak → refuse / no undeclared tools).

## Cost meters

Shared per-office meters (LLM/embed tokens, messages, SMS segments). **Memory mode** keeps an in-process `InMemoryCostMeter`. When `DATABASE_URL` / postgres runtime is on, API uses write-through `PostgresCostMeter` → durable `cost_meters` rows (hydrate on boot). Soft warn only when daily LLM tokens cross `COST_METER_SOFT_WARN_LLM_TOKENS` (default 200k) — **no hard turn-blocking caps** in this pass.

```bash
curl -s -H 'x-ai-employee-role: office_admin' \
  "http://localhost:3001/v1/offices/$OFFICE/cost-meters" | jq .
```

## Office offboard stub

Ops-only TrustPlane hygiene:

```bash
curl -s -X POST -H 'x-ai-employee-role: ops' \
  "http://localhost:3001/v1/offices/$OFFICE/offboard" | jq .
```

Clears cases, messages, activity, policy drafts, channel bindings, cost meters, and mirrored knowledge sources for that `officeId`. Emits audit `office.offboarded`. Fixture handbook remains process-global in `KB_MODE=fixture` (PE assumption). Other offices untouched.

## Draft subprocessor list (stub)

| Subprocessor | Purpose | Region (intent) | Notes |
| --- | --- | --- | --- |
| Amazon Web Services | Host, RDS, S3, Bedrock, Secrets Manager, KMS | `ap-southeast-2` | Primary data plane |
| Anthropic (via Bedrock) | Claude inference | AU Bedrock | Direct Anthropic API = non-AU fallback only |
| Twilio | SMS / WhatsApp sandbox | Global CPaaS; content transit | Optional for M0 demo |
| Postmark (or SES) | Transactional email | Confirm before pilot | Stub locally via Mailpit |
| Clerk or Auth0 | Portal AuthN (`AUTH_MODE=clerk\|auth0`) | Confirm region/data residency | Local uses `DEV_AUTH=1` + role header |
| Sentry (optional) | Error telemetry | Confirm | Off by default |
| OpenTelemetry → CloudWatch | Metrics/logs | `ap-southeast-2` | Rough meters in-app for M0 |

Update this stub before any external pilot; every row needs an explicit region decision.

## Portal RBAC (office routes)

Office REST routes require an `AuthPrincipal` from `createAuthProvider`:

| Mode | How |
| --- | --- |
| `AUTH_MODE=dev` / `DEV_AUTH=1` | `x-ai-employee-role: customer\|office_admin\|ops` |
| Signed-dev | `x-ai-employee-dev-auth` HMAC (`DEV_AUTH_SECRET`) |
| `AUTH_MODE=clerk` / `auth0` | Bearer JWT seam (verify not wired; fails closed) |

Unauthorized role actions return **403** (e.g. customer → takeover / hire / audit). Webhooks stay public + signature. Details: [local-dev.md](./local-dev.md).

## Out of scope (this lane)

- Live Secrets Manager / KMS clients (naming + Compose path only)
- Hard cost caps / billing
- Property / PMS / arrears
- Live Clerk/Auth0 JWT verify (seam only)
