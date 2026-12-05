# Local development (Foundation M0)

Proven path on a laptop with **Docker Compose**, **mock Bedrock**, and **fixture handbook KB**. No AWS required.

## Prerequisites

- Node 22+
- pnpm 9+ (`corepack enable && corepack prepare pnpm@9.15.0 --activate`)
- Docker Engine + Compose plugin

## Exact commands

```bash
# 0. Clone & enter
cd ai-employee   # or this repo root

# 1. Infra — Postgres+pgvector, S3 mock (adobe/s3mock), Mailpit
docker compose -f infra/compose/docker-compose.yml up -d
# equivalent: make up

# 2. Env (safe local defaults — fake/stub Bedrock)
cp .env.example .env
# Defaults: LLM_MODE=mock, KB_MODE=fixture, OUTBOX_MODE=memory, SMS/email stubs
# DATABASE_URL set → Case/Session + audit persist in Postgres (local demo path)

# 3. Install + build workspace packages
pnpm install   # or: make install
pnpm build     # or: make build

# 4. Migrate schema (needs Postgres up) — includes cases, messages, audit_events, outbox, KB
pnpm migrate
# equivalent: make migrate

# 5. Seed / sanity-check demo office + handbook KB (+ Postgres demo tenant/employee)
pnpm proto
# equivalent: make proto

# 6. Run processes (three terminals)
make dev-api       # :3001  — or: pnpm dev:api
make dev-worker    # :3002  — needed when OUTBOX_MODE=postgres; harmless otherwise
make dev-portal    # :3000  — or: pnpm dev:portal
```

| Surface | URL |
| --- | --- |
| Portal | http://localhost:3000 |
| API health | http://localhost:3001/healthz (`persistence` reports memory vs postgres) |
| Worker health | http://localhost:3002/healthz |
| Mailpit | http://localhost:8025 |
| S3 mock | http://localhost:9090 (adobe/s3mock; unused by chat path) |

Demo office ID: `11111111-1111-4111-8111-111111111111`  
Employee: **Alex**

## Auth + roles (local, no Clerk)

Default `.env`: `AUTH_MODE=dev` + `DEV_AUTH=1`. No Clerk/Auth0 account needed.

| Role | Header value | Portal sees | API can |
| --- | --- | --- | --- |
| **Customer** | `customer` | Chat only | Chat + read employee chrome |
| **Office Admin** | `office_admin` | Hire · KB · Chat · Live · Audit | Hire, sync, takeover, audit (no `auth.impersonation`) |
| **Ops** | `ops` | Same ops shell + platform list | All admin + `/v1/platform/offices` + full audit |

### Switch roles in the portal

Header **role switcher** (`Customer` · `Office Admin` · `Ops`) sets `x-ai-employee-role` on every API call and filters the rail. Choice persists in `localStorage` (`ai-employee.portal.role`).

### Switch roles via curl

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# Customer chat
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: customer' \
  -d '{"message":"What are your office hours?"}' | jq .

# Customer blocked from hire
curl -s -o /dev/null -w '%{http_code}\n' -X PUT \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: customer' \
  -d '{"name":"Nope"}' \
  "http://localhost:3001/v1/offices/$OFFICE/employee"
# → 403

# Ops platform list
curl -s -H 'x-ai-employee-role: ops' \
  "http://localhost:3001/v1/platform/offices" | jq .
```

### Signed-dev header (optional)

When you want HMAC instead of trusting the plain role header (`DEV_AUTH=0` + `DEV_AUTH_SECRET=…`):

```bash
# Payload is base64url(JSON).hmac — helper lives in @ai-employee/foundation-trust (signDevAuth)
# Header: x-ai-employee-dev-auth: <token>
```

### Clerk / Auth0 seam

Set `AUTH_MODE=clerk` (+ `CLERK_SECRET_KEY`) or `AUTH_MODE=auth0` (+ `AUTH0_DOMAIN` / `AUTH0_AUDIENCE`) when wiring production AuthN. Providers live in `@ai-employee/foundation-trust` (`createAuthProvider`). JWT verify is intentionally not wired yet — local stays on `dev`.

## Demo script (portal + curls)

### Customer demo agents (one command)

With API (+ portal) already up, launch named customer personas so Alex responds and Chat / Live / presence move:

```bash
make demo-customers
# equivalent: DEMO_CUSTOMERS_EXTERNAL_API=1 pnpm demo:customers
# subset:     DEMO_CUSTOMERS=maya,jordan make demo-customers
```

| Persona | Channel | Beat |
| --- | --- | --- |
| **Maya** | Portal chat | Hours FAQ → grounded |
| **Jordan** | Portal chat | Out-of-scope → refuse |
| **Sam** | Portal + request-escalate | Soft escalate → HITL pause |
| **Riley** | Email webhook (Postmark-shaped) | Hours inject → grounded |
| **Priya** | SMS webhook (Twilio-shaped) | Hours inject → grounded |

Demo load only (mock LLM/KB) — not production multi-tenant bots. Headless without a shared portal API: `DEMO_CUSTOMERS_SPAWN=1 pnpm demo:customers`.

### A. Grounded FAQ with citations

Portal → **Customer** → Chat → ask: `What are your office hours?`  
Expect grounded reply + citation chips from the handbook.

```bash
OFFICE=11111111-1111-4111-8111-111111111111
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: customer' \
  -d '{"message":"What are your office hours?"}' | jq .
```

### B. Refuse path

Ask something outside the handbook (portal or curl):

```bash
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: customer' \
  -d '{"message":"What is the CEO sandwich preference xyzzy?"}' | jq .
```

Expect `outcome: "refused"` (or `escalated` if Hire/office `emptyRetrievePolicy=escalate`, or env `AGENT_EMPTY_RETRIEVE_POLICY=escalate` as fallback only).

Flip without restart (Hire UI or):

```bash
curl -s -X PUT "http://localhost:3001/v1/offices/$OFFICE/employee" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"emptyRetrievePolicy":"escalate"}' | jq .
```

### B2. Customer request escalate (Chat CTA)

After a refuse, Chat shows **Escalate to a human** (not dead copy). That calls `request-escalate` → audit `answer.escalated` (`reason: customer_requested`) and option-A HITL pause (`hitl.takeover`, actor `escalate-hitl`).

```bash
CASE=<caseId from refuse>
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/request-escalate" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: customer' \
  -d '{"message":"Please escalate to a human."}' | jq .
curl -s -H 'x-ai-employee-role: office_admin' \
  "http://localhost:3001/v1/offices/$OFFICE/metrics" | jq '.metrics.rates,.metrics.openEscalations,.metrics.hitlTiming'
```

### C. One-click takeover → Audit

1. Portal → **Office Admin** or **Ops** → **Live** → open the case → **Take over**
2. **Audit** → confirm `hitl.takeover` with `reason` (default `boss_manual`) and prior grounded/refuse/escalated events; header shows time-to / time-in HITL
3. **Release** with an outcome (e.g. Handed back / Approved spend) — Audit `hitl.release.payload.resolution`

```bash
CASE=<caseId from chat>
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/takeover" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"actor":"office-admin","reason":"boss_manual"}' | jq .
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/release" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"actor":"office-admin","resolution":"handed_back"}' | jq .
curl -s -H 'x-ai-employee-role: office_admin' \
  "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/audit" | jq .
```

### C1b. Spend-cap demo (Property pack — Live pause)

Hire **Property Office**, leave `PROPERTY_SPEND_AUTO_APPROVE` unset/false (demo-honest). Then either:

1. **Chat** as customer: `Emergency plumber quote $900 over spend cap` → mock route opens `maintenance_note_create` over $500 → Live shows spend-cap pause
2. Or Ops invoke (same path smoke uses):

```bash
# after hire packId=property-office + a caseId
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/agent/tools/invoke" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"tool":"maintenance_note_create","caseId":"'"$CASE"'","input":{"enquiryId":"enq_mock_1","body":"Over-cap trade","estimatedSpendAud":900,"spendCapAud":500,"officeId":"'"$OFFICE"'","caseId":"'"$CASE"'"}}' | jq .
```

Release with `resolution: "approved_spend"` (or declined). Set `PROPERTY_SPEND_AUTO_APPROVE=true` only for stub-happy unit paths.

### C2. Save as policy (HITL reply → KB draft → approve → sync)

Boss corrections do **not** silently retrain the employee. Promote an outbound human reply to a draft, then explicitly approve on KB Sync:

1. **Live** (while taken over) → **Reply as human** → **Send as human** → **Save as policy** on that bubble → **Review on KB Sync**
2. **KB Sync** → **Policy drafts** → edit title/body if needed → **Approve & sync** (or **Discard**)
3. **Chat** → ask about the new policy — default local path merges fixture handbook + synced uploads, so the answer should cite the new article
4. **Audit** → `kb.draft.created` → `kb.draft.approved` → `kb.draft.synced` (+ `kb.sync.*`)

```bash
CASE=<caseId>
# after takeover + human message (message id from case payload):
MSG=<messageId>
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/policy-drafts" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d "{\"caseId\":\"$CASE\",\"messageId\":\"$MSG\",\"title\":\"Bond interest refunds\"}" | jq .
DRAFT=<draftId>
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/policy-drafts/$DRAFT/approve" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"actor":"office-admin"}' | jq .
```

Synced drafts become an **upload** knowledge source. Default chat (`KB_MODE=fixture`) merges fixture handbook **plus** ingested upload/vector chunks so Approve & sync is demo-honest without flipping env. Set `KB_MODE=vector` for vector-only retrieve. With `DATABASE_URL`, policy drafts persist in Postgres across API restarts (`make migrate` applies `0007_policy_drafts.sql`).

### D. SMS / email stubs (second channel; no vendor secrets)

When `WEBHOOK_SECRET` / `TWILIO_AUTH_TOKEN` are unset, signatures are skipped (local stub mode). TrustPlane replay guard still dedupes by signature + `MessageSid` / `MessageID` when present.

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# JSON inject (Twilio SMS)
curl -s -X POST "http://localhost:3001/v1/webhooks/twilio" \
  -H 'content-type: application/json' \
  -d "{\"MessageSid\":\"SM-local-1\",\"From\":\"+61400000000\",\"Body\":\"What are your office hours?\",\"OfficeId\":\"$OFFICE\"}" | jq .

# Form-urlencoded inject (same adapter)
curl -s -X POST "http://localhost:3001/v1/webhooks/sms" \
  -H 'content-type: application/x-www-form-urlencoded' \
  --data-urlencode "MessageSid=SM-local-form-1" \
  --data-urlencode "From=+61400000000" \
  --data-urlencode "To=+61411111111" \
  --data-urlencode "Body=What are your office hours?" \
  --data-urlencode "OfficeId=$OFFICE" | jq .

# Postmark-shaped email inject
curl -s -X POST "http://localhost:3001/v1/webhooks/postmark" \
  -H 'content-type: application/json' \
  -d "{\"MessageID\":\"pm-local-1\",\"From\":\"maya@example.com\",\"Subject\":\"Hours\",\"TextBody\":\"What are your office hours?\",\"OfficeId\":\"$OFFICE\"}" | jq .
```

Outbound: SMS/email **stub** when `SMS_MODE`/`EMAIL_MODE` stay at defaults without Twilio SMS / SMTP send paths. Hire → **Save & sync** shows SMS/email **stub**.

### E. Twilio WhatsApp sandbox (optional)

Requires a Twilio account with **Try WhatsApp / Sandbox** enabled. No live Meta WABA needed. Keep `WHATSAPP_MODE=stub` and omit `TWILIO_*` for CI / everyday local — Hire stays **stub**.

1. **Fill env** (`.env`):

```bash
WHATSAPP_MODE=sandbox
WHATSAPP_PROVIDER=twilio-whatsapp
TWILIO_ACCOUNT_SID=ACxxxxxxxx
TWILIO_AUTH_TOKEN=your_auth_token
TWILIO_WHATSAPP_FROM=whatsapp:+14155238886   # Console sandbox number
# Must match the public URL Twilio POSTs to (for X-Twilio-Signature):
PUBLIC_WEBHOOK_BASE_URL=https://YOUR_SUBDOMAIN.ngrok-free.app
```

2. **Tunnel → local API** (pick one):

```bash
# ngrok
ngrok http 3001
# cloudflared
cloudflared tunnel --url http://localhost:3001
```

Copy the HTTPS origin into `PUBLIC_WEBHOOK_BASE_URL` (no trailing slash). Restart the API after changing `.env`.

3. **Twilio Console → Messaging → Try it out → WhatsApp**  
   Sandbox settings → **When a message comes in**:

```text
https://YOUR_SUBDOMAIN.ngrok-free.app/v1/webhooks/twilio-whatsapp
```

Method: `HTTP POST`. (Alias path `/v1/webhooks/whatsapp` also resolves.)

4. **Join the sandbox** from your handset: send the Console join code (e.g. `join <keyword>`) to the sandbox number.

5. **Test inbound** — text a handbook FAQ (e.g. office hours). Expect API 200 + agent turn; outbound reply uses Twilio Messages API when credentials are set.

Unsigned local inject (no Twilio; `TWILIO_AUTH_TOKEN` unset so signature is skipped):

```bash
OFFICE=11111111-1111-4111-8111-111111111111
curl -s -X POST "http://localhost:3001/v1/webhooks/twilio-whatsapp" \
  -H 'content-type: application/x-www-form-urlencoded' \
  --data-urlencode "MessageSid=SMlocal-wa-1" \
  --data-urlencode "From=whatsapp:+61400000000" \
  --data-urlencode "To=whatsapp:+14155238886" \
  --data-urlencode "Body=What are your office hours?" \
  --data-urlencode "OfficeId=$OFFICE" | jq .
```

Hire → **Save & sync** marks WhatsApp **sandbox** when all three `TWILIO_*` vars are present, else **stub**. Do not claim a customer production number until WABA + templates are live (`WHATSAPP_MODE=live` → Hire **connected**).

### F. Twilio SMS sandbox (optional)

Shares `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` with WhatsApp. Needs a Twilio SMS-capable from-number.

1. **Fill env** (`.env`):

```bash
SMS_MODE=sandbox
TWILIO_ACCOUNT_SID=ACxxxxxxxx
TWILIO_AUTH_TOKEN=your_auth_token
TWILIO_SMS_FROM=+61400000000
PUBLIC_WEBHOOK_BASE_URL=https://YOUR_SUBDOMAIN.ngrok-free.app
```

2. **Tunnel** (same as §E) and point Twilio Messaging webhook to:

```text
https://YOUR_SUBDOMAIN.ngrok-free.app/v1/webhooks/twilio
```

Alias paths `/v1/webhooks/sms` also resolve. Signature verify uses TrustPlane `verifyTwilioRequest` when `TWILIO_AUTH_TOKEN` is set (optional `X-Twilio-Timestamp` skew).

3. **Unsigned local inject** — omit `TWILIO_AUTH_TOKEN` or leave secrets unset (see §D).

Hire → **Save & sync**: SMS **sandbox** when SID + token + `TWILIO_SMS_FROM` (or `TWILIO_FROM`) are set; **connected** only if `SMS_MODE=live`.

### G. Email via Mailpit (local SMTP)

Compose already runs **Mailpit** (`:1025` SMTP, `:8025` UI).

1. **Fill env** (`.env`):

```bash
EMAIL_MODE=smtp
EMAIL_PROVIDER=postmark
EMAIL_FROM=alex@northside.example
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
```

2. Restart the API. Inbound webhook stays Postmark/SES-**shaped** JSON at `/v1/webhooks/postmark` (HMAC via `WEBHOOK_SECRET` / `POSTMARK_WEBHOOK_SECRET` when set). Outbound agent replies use plain SMTP → Mailpit.

3. Trigger an email-channel turn (webhook inject from §D, or Hire connect + case on email). Open http://localhost:8025 and confirm the outbound message.

Postmark (`POSTMARK_SERVER_TOKEN`) / SES (`SES_FROM`, `AWS_SES_REGION`) env names are reserved; send returns `*_not_wired` until those providers are implemented. Hire shows **mailpit** for `EMAIL_MODE=smtp`, **connected** only when postmark/ses mode + tokens are present.

## Automated smoke (no AWS)

```bash
# Starts API temporarily; asserts grounded + refuse + takeover/release + portal/SMS/email
pnpm smoke
# or: make smoke
```

Uses `LLM_MODE=mock`, `KB_MODE=fixture`, and `OUTBOX_MODE=memory` by default. With Compose `DATABASE_URL` set, Case/audit land in Postgres; CI omits Docker and uses the in-memory fallback.

## Evals (golden sets, no AWS)

Offline gates — fixture/mock only (no API process, Bedrock, or PropertyMe):

```bash
# Full CI gate (grounding then Property pack workflows)
pnpm --filter @ai-employee/foundation-agent... build
pnpm --filter @ai-employee/pack-property-office... build
pnpm eval
# or: make eval

# Suites alone
pnpm eval:grounding    # Foundation cite-or-refuse (no Property/PMS)
pnpm eval:property     # enquiry / spend-gate / hardship-stop (MockPms + mock LLM)
```

Full details: **[docs/evals.md](./evals.md)**.

## What is stubbed locally

| Concern | Local default |
| --- | --- |
| LLM | `MockLlmGateway` (`LLM_MODE=mock`) — no Bedrock |
| Embeddings (ingest) | Deterministic stub (`EMBED_MODE=stub`) |
| Chat KB | Fixture handbook (`KB_MODE=fixture`) |
| KB store | In-memory (`KB_STORE=memory`); set `postgres` after migrate for pgvector |
| Confluence | `CONFLUENCE_MODE=mock` fixture space; live needs BASE_URL + EMAIL + API_TOKEN |
| Google Drive | `GOOGLE_DRIVE_MODE=mock` fixture folder; live prefers service account (or OAuth) |
| SMS | Twilio webhook + stub send; sandbox when `TWILIO_*` + `SMS_MODE` (see §F) |
| Email | Postmark/SES-shaped webhook; stub or SMTP→Mailpit (see §G) |
| WhatsApp | Stub unless `TWILIO_*` + `WHATSAPP_MODE=sandbox` (see §E) |
| Auth | `DEV_AUTH=1` + role header / portal switcher (Clerk/Auth0 seam ready) |
| Outbox | `OUTBOX_MODE=memory` inline flush (default); set `postgres` + run worker for durable delivery |
| Case/audit runtime | Postgres when `DATABASE_URL` set; in-memory when unset (CI) |
| TrustPlane | Webhook verify + replay helpers; LLM redaction; cost meters — see [trust-plane.md](./trust-plane.md) |

## Optional: vector ingest path

```bash
# .env
KB_MODE=vector
KB_STORE=postgres   # after make up && make migrate
```

Then register/sync upload sources via `/v1/offices/:officeId/knowledge/*` (see root README).

## Confluence KB connector (primary)

`KnowledgeSource` type **`confluence`** syncs a space (or page allowlist) through Confluence Cloud REST (`email` + API token basic auth), then reuses the same chunk → embed → retrieve path as upload/URL.

| Env | Default | Purpose |
| --- | --- | --- |
| `CONFLUENCE_MODE` | `mock` | `mock` = fixture space (CI/offline); `live` = real REST |
| `CONFLUENCE_BASE_URL` | — | e.g. `https://acme.atlassian.net` (no `/wiki` suffix required) |
| `CONFLUENCE_EMAIL` | — | Atlassian account email |
| `CONFLUENCE_API_TOKEN` | — | [API token](https://id.atlassian.com/manage-profile/security/api-tokens) |
| Office secrets | — | Staging injects the same names from `ai-employee/office/<officeId>/confluence` |

### Mock / CI (no live Confluence)

Leave `CONFLUENCE_MODE=mock` (or unset). Portal **Hire / Connect** or **KB Sync** → Connect Confluence with space key `HANDBOOK` registers a source and syncs fixture pages (hours / support / privacy).

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# Register + sync (mock client — no network)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/sources" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"type":"confluence","config":{"spaceKey":"HANDBOOK","title":"Demo Confluence"}}' | jq .

SRC=<id from above>
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/sources/$SRC/sync" \
  -H 'x-ai-employee-role: office_admin' | jq .

# Preview vector retrieve (ingested chunks; chat still uses fixture unless KB_MODE=vector)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/search" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"query":"office hours Sydney"}' | jq .
```

Package tests cover mock sync + a live-client fetch stub:

```bash
pnpm --filter @ai-employee/foundation-knowledge test
```

### Live Confluence Cloud

```bash
# .env
CONFLUENCE_MODE=live
CONFLUENCE_BASE_URL=https://YOUR_SITE.atlassian.net
CONFLUENCE_EMAIL=bot@example.com
CONFLUENCE_API_TOKEN=your_api_token
KB_MODE=vector   # optional: chat answers from ingested pages
```

Restart API, then Hire/KB Sync with your real `spaceKey` (optional `pageIds` allowlist in config). Credentials never appear in audit/health payloads — only `spaceKey` / titles.

## Google Drive KB connector (second source)

`KnowledgeSource` type **`google_drive`** syncs a Drive folder (Docs + text/markdown/html/json) through Drive v3, then reuses the same chunk → embed → retrieve path as Confluence/upload/URL.

| Env | Default | Purpose |
| --- | --- | --- |
| `GOOGLE_DRIVE_MODE` | `mock` | `mock` = fixture folder (CI/offline); `live` = real Drive API |
| `GOOGLE_DRIVE_AUTH` | `service_account` | `service_account` (preferred for server sync) or `oauth` |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | — | Service account client email |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | — | PEM private key (literal `\n` ok in `.env`) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | — | Alternate: full service-account JSON blob |
| `GOOGLE_OAUTH_CLIENT_ID` / `SECRET` / `REFRESH_TOKEN` | — | OAuth refresh-token path when not using SA |
| Office secrets | — | Staging injects the same names from `ai-employee/office/<officeId>/google_drive` |

**Service account (preferred):** create a Google Cloud service account with Drive read scope, download the JSON key, share the target Drive folder with the SA email (Viewer). Set `GOOGLE_DRIVE_MODE=live` + SA env vars.

**OAuth (documented alternative):** create an OAuth client, obtain a refresh token with `drive.readonly`, set `GOOGLE_DRIVE_AUTH=oauth` plus the three `GOOGLE_OAUTH_*` vars.

### Mock / CI (no live Google)

Leave `GOOGLE_DRIVE_MODE=mock` (or unset). Portal **Hire / Connect** or **KB Sync** → Connect Google Drive with folder id `mock-folder-handbook` registers a source and syncs fixture docs (hours / support / privacy).

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# Register + sync (mock client — no network)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/sources" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"type":"google_drive","config":{"folderId":"mock-folder-handbook","title":"Demo Drive"}}' | jq .

SRC=<id from above>
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/sources/$SRC/sync" \
  -H 'x-ai-employee-role: office_admin' | jq .

# Preview vector retrieve (ingested chunks; chat still uses fixture unless KB_MODE=vector)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/search" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: office_admin' \
  -d '{"query":"office hours Sydney"}' | jq .
```

Package tests cover mock sync + a live-client OAuth/fetch stub:

```bash
pnpm --filter @ai-employee/foundation-knowledge test
```

### Live Google Drive

```bash
# .env — prefer service account
GOOGLE_DRIVE_MODE=live
GOOGLE_DRIVE_AUTH=service_account
GOOGLE_SERVICE_ACCOUNT_EMAIL=bot@YOUR_PROJECT.iam.gserviceaccount.com
GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
# Or: GOOGLE_SERVICE_ACCOUNT_JSON={"type":"service_account",...}

# Alternate OAuth
# GOOGLE_DRIVE_AUTH=oauth
# GOOGLE_OAUTH_CLIENT_ID=...
# GOOGLE_OAUTH_CLIENT_SECRET=...
# GOOGLE_OAUTH_REFRESH_TOKEN=...

KB_MODE=vector   # optional: chat answers from ingested files
```

Restart API, then Hire/KB Sync with your real Drive `folderId` (optional `fileIds` / `mimeTypes` in config). Credentials never appear in audit/health payloads — only `folderId` / titles. Share the folder with the service-account email before syncing.

## Makefile targets

| Target | Action |
| --- | --- |
| `make help` | List common targets |
| `make up` / `down` | Compose Postgres+pgvector, S3 mock, Mailpit |
| `make install` / `build` | `pnpm install` / turbo build |
| `make migrate` | Apply SQL migrations |
| `make proto` | Migrate + seed/sanity handbook |
| `make dev-api` / `dev-worker` / `dev-portal` | Dev servers (:3001 / :3002 / :3000) |
| `make smoke` | Happy-path smoke without AWS |
| `make demo-customers` | Named customer personas against local API (Chat/Live/presence) |
| `make eval` | Grounding + Property pack workflow goldens (mock; no AWS) |
| `make eval-grounding` | Foundation cite-or-refuse golden set |
| `make eval-property` | Property Office pack workflow golden set |
| `make test` / `typecheck` / `check-forbidden` | CI-equivalent checks |

## Outbox + worker

Outbound channel sends go through the Postgres **outbox** (or in-memory outbox in CI).

| `OUTBOX_MODE` | Who delivers |
| --- | --- |
| `memory` (default) | API inline-flushes after enqueue — smoke/CI need no worker |
| `postgres` | `apps/worker` polls, claims (`FOR UPDATE SKIP LOCKED`), sends via ChannelAdapters, retries with backoff |

```bash
OUTBOX_MODE=postgres pnpm --filter @ai-employee/api dev
OUTBOX_MODE=postgres pnpm --filter @ai-employee/worker dev
```

Worker health: `http://localhost:3002/healthz`. Idempotency key: `channel.send:<messageId>`.
