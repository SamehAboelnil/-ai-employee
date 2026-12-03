# AI Employee — Foundation M0

Named digital employee on **portal** (SMS/email next), grounded on a **KB** with **cite-or-refuse**, HITL takeover, and append-only audit — **no Property/PMS**.

Locked stack: TypeScript (Node 22) · Fastify `api` · worker · Next.js `portal` · Postgres+pgvector · Docker Compose · Bedrock Claude (Sydney) behind `LlmGateway` (mock locally).

## Freezes

1. Foundation only — channels + KB + generic agent.  
2. No Property/PMS/arrears under `packages/foundation-*`.  
3. ToolBus stays five tools.  
4. Portal stays thin.  
5. Zero domain packs enabled.  
6. WhatsApp may slip; SMS+email+portal still exit.

## Repo layout

```
apps/api          Fastify — REST + GenericAgent.turn
apps/worker       Outbox / KB sync stub
apps/portal       Next.js portal (Hire · KB · Chat · Live · Audit)
packages/foundation-*   contracts, db, agent, knowledge, llm, audit, channels, trust
infra/compose     Postgres+pgvector, MinIO, Mailpit
infra/terraform   AWS stub (later)
evals/grounding   Golden Q&A samples
```

## Prerequisites

- Node 22+
- pnpm 9+
- Docker (Compose)

## How to run locally

```bash
# 1. Install
pnpm install

# 2. Infra (Postgres+pgvector, MinIO, Mailpit)
make up
# or: docker compose -f infra/compose/docker-compose.yml up -d

# 3. Copy env
cp .env.example .env

# 4. Build packages
pnpm build

# 5. Migrate schema (core Tenant/Office/Employee/Case/Audit/Activity/…)
make migrate

# 6. Seed / sanity-check fixture KB
make proto

# 7. Run API + portal (separate terminals)
pnpm --filter @ai-employee/api dev
pnpm --filter @ai-employee/portal dev
# optional worker stub:
pnpm --filter @ai-employee/worker dev
```

- Portal: http://localhost:3000 (role switcher: Customer · Office Admin · Ops)  
- API health: http://localhost:3001/healthz  
- Mailpit UI: http://localhost:8025  
- MinIO console: http://localhost:9001  

### SMS / email webhook stubs

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# Twilio-shaped SMS (unsigned when WEBHOOK_SECRET unset)
curl -s -X POST "http://localhost:3001/v1/webhooks/twilio" \
  -H 'content-type: application/json' \
  -d "{\"MessageSid\":\"SM1\",\"From\":\"+61400000000\",\"Body\":\"What are your office hours?\",\"OfficeId\":\"$OFFICE\"}"

# Postmark-shaped email
curl -s -X POST "http://localhost:3001/v1/webhooks/postmark" \
  -H 'content-type: application/json' \
  -d "{\"MessageID\":\"pm1\",\"From\":\"maya@example.com\",\"TextBody\":\"What are your office hours?\",\"OfficeId\":\"$OFFICE\"}"
```

When `WEBHOOK_SECRET` is set, send `X-Webhook-Signature: sha256=<hmac>` (and optional timestamp headers).

### Chat curl (cite-or-refuse slice)

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# Grounded (fixture handbook)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -d '{"message":"What are your office hours?"}'

# Refuse (no KB overlap)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -d '{"message":"What is the CEO sandwich preference xyzzy?"}'
```

### LLM / Agent

| Env | Default | Notes |
| --- | --- | --- |
| `LLM_MODE` | `mock` | `mock` · `bedrock` · `anthropic` |
| `LLM_ALLOW_NON_AU_FALLBACK` | `false` | Required for `anthropic` (non-AU); off by lock |
| `BEDROCK_*` / `AWS_REGION` | `ap-southeast-2` | Claude Sonnet-class + Titan embed IDs (spike-pin) |
| `AGENT_MAX_TOOL_CALLS` | `6` | ToolBus budget / turn |
| `AGENT_EMPTY_RETRIEVE_POLICY` | `refuse` | Or `escalate` |

`pnpm --filter @ai-employee/foundation-llm test` and `…/foundation-agent test` cover factory, ToolBus (five tools), cite-or-refuse, HITL pause, budgets.

### Knowledge upload → chunk → embed → retrieve

Default chat still uses the fixture Retriever (`KB_MODE=fixture`). Upload/URL ingest uses the KnowledgeSource registry (`KB_STORE=memory` locally, or `postgres` for pgvector).

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# Register an upload source
SOURCE=$(curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/sources" \
  -H 'content-type: application/json' \
  -d '{"type":"upload","config":{"title":"Handbook","filename":"handbook.md","content":"# Hours\nOffice hours are 9-5 Sydney.\n"}}' | jq -r .id)

# Sync (chunk → embed → store)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/sources/$SOURCE/sync" | jq .

# Health + preview search (citations include syncedAt)
curl -s "http://localhost:3001/v1/offices/$OFFICE/knowledge/sources/$SOURCE" | jq .
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/knowledge/search" \
  -H 'content-type: application/json' \
  -d '{"query":"office hours"}' | jq .
```

For pgvector persistence: `make up && make migrate`, then `KB_STORE=postgres`. Set `KB_MODE=vector` to point chat/agent at the ingested Retriever.

`LLM_MODE=mock` / `EMBED_MODE=stub` by default — Bedrock stays behind `LlmGateway` for staging.

## Forbidden-domain check

```bash
pnpm check:forbidden
```

CODEOWNERS + this script ban Property/PMS/arrears/tenancy vertical terms under foundation paths.

## Auth

Clerk (default) or Auth0 — wire in portal-admin lane; local slice uses demo office IDs.

## Source of truth

Build spec (store): `docs/ai-employee-foundation-build-spec.md` in the AI-Employee project context.
