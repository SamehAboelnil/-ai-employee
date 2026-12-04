# AI Employee — Foundation M0

Named digital employee on **portal** (+ SMS/email stubs), grounded on a **KB** with **cite-or-refuse**, HITL takeover, and append-only audit — **no Property/PMS**.

Locked stack: TypeScript (Node 22) · Fastify `api` · worker · Next.js `portal` · Postgres+pgvector · Docker Compose · Bedrock Claude (Sydney) behind `LlmGateway` (**mock locally**).

`make help` lists targets. Full walkthrough: **[docs/local-dev.md](docs/local-dev.md)**.

## Freezes

1. Foundation only — channels + KB + generic agent.  
2. No Property/PMS/arrears under `packages/foundation-*`.  
3. ToolBus stays five tools.  
4. Portal stays thin.  
5. Domain packs live under `packs/` (Property Office scaffold exists); Foundation stays pack-free until an app calls `registerPack`.  
6. WhatsApp may slip; SMS+email+portal still exit. Twilio sandbox optional: [docs/whatsapp-bsp-spike.md](docs/whatsapp-bsp-spike.md) + [docs/local-dev.md](docs/local-dev.md) §E (stub when `TWILIO_*` unset).

## Quick start (local — proven path)

No AWS, Clerk, Twilio, Confluence, or Drive credentials required for the default path.

```bash
pnpm install                  # or: make install
cp .env.example .env          # LLM_MODE=mock, KB_MODE=fixture, OUTBOX_MODE=memory, DATABASE_URL
make up                       # Postgres+pgvector, S3 mock, Mailpit
make build
make migrate                  # cases/messages/audit_events/outbox (+ KB)
make proto                    # demo office + handbook (seeds Postgres when URL set)

# three terminals (or use pnpm dev:*)
make dev-api                  # :3001
make dev-worker               # :3002 — required only when OUTBOX_MODE=postgres
make dev-portal               # :3000

make smoke                    # grounded + refuse + takeover + portal/SMS/email (no AWS)
make eval                     # grounding + Property pack workflow goldens (mock; no AWS)
```

| Surface | URL |
| --- | --- |
| Portal | http://localhost:3000 (Customer · Office Admin · Ops) |
| API health | http://localhost:3001/healthz (`persistence` in body) |
| Worker health | http://localhost:3002/healthz |
| Mailpit | http://localhost:8025 |
| S3 mock | http://localhost:9090 |

Demo office: `11111111-1111-4111-8111-111111111111` · employee **Alex**.

### Local clarity

| Concern | Default | Notes |
| --- | --- | --- |
| LLM / embeddings | `mock` / `stub` | Set `LLM_MODE=bedrock` only with AU credentials |
| Chat KB | `KB_MODE=fixture` | Handbook + ingested uploads (merged); `vector` + `KB_STORE=postgres` for vector-only |
| Persistence | `DATABASE_URL` → Postgres | Unset URL → in-memory (CI without Docker) |
| Outbox | `OUTBOX_MODE=memory` | API inline flush; `postgres` needs worker |
| Channels | stub / unsigned webhooks | Twilio/Mailpit optional — see local-dev §D–G |
| Auth | `AUTH_MODE=dev` + `DEV_AUTH=1` | Portal role switcher; Clerk/Auth0 seam only |

## Repo layout

```
apps/api          Fastify — REST + GenericAgent.turn + webhooks
apps/worker       Outbox poll → ChannelAdapters (+ /healthz)
apps/portal       Next.js (Hire · KB · Chat · Live · Audit)
packages/foundation-*   contracts, db, agent, knowledge, llm, audit, channels, trust
packs/property-office   M1-V Property Office pack (stub PMS; not in foundation)
infra/compose     Postgres+pgvector, S3 mock, Mailpit
infra/terraform   AU staging (ECS/RDS/S3/Secrets/ECR) — see docs/staging-deploy.md
evals/grounding   Foundation golden Q&A (`pnpm eval:grounding`)
evals/property-office  Property pack workflow goldens (`pnpm eval:property`)
docs/local-dev.md Exact local demo commands
docs/staging-deploy.md  Terraform apply/destroy runbook (needs AWS; CI does not apply)
docs/evals.md     Grounding + Property pack eval how-to
docs/trust-plane.md  AU residency, secrets naming, subprocessors, meters
scripts/m0-smoke.mjs  Happy-path smoke without AWS
```

## Demo curls

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# Grounded FAQ (citations)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: customer' \
  -d '{"message":"What are your office hours?"}' | jq .

# Refuse
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -H 'x-ai-employee-role: customer' \
  -d '{"message":"What is the CEO sandwich preference xyzzy?"}' | jq .

# SMS stub (unsigned when WEBHOOK_SECRET / TWILIO_AUTH_TOKEN unset)
curl -s -X POST "http://localhost:3001/v1/webhooks/twilio" \
  -H 'content-type: application/json' \
  -d "{\"MessageSid\":\"SM1\",\"From\":\"+61400000000\",\"Body\":\"What are your office hours?\",\"OfficeId\":\"$OFFICE\"}" | jq .

# Rough per-office cost meters (tokens + messages)
curl -s -H 'x-ai-employee-role: office_admin' \
  "http://localhost:3001/v1/offices/$OFFICE/cost-meters" | jq .
```

After chat, takeover + audit (or release):

```bash
CASE=<caseId>
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/takeover" \
  -H 'content-type: application/json' -H 'x-ai-employee-role: office_admin' \
  -d '{"actor":"office-admin"}' | jq .
curl -s -H 'x-ai-employee-role: office_admin' \
  "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/audit" | jq .
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/release" \
  -H 'content-type: application/json' -H 'x-ai-employee-role: office_admin' \
  -d '{"actor":"office-admin"}' | jq .
```

## Config defaults (local)

| Env | Default | Notes |
| --- | --- | --- |
| `LLM_MODE` | `mock` | `mock` · `bedrock` · `anthropic` |
| `LLM_ALLOW_NON_AU_FALLBACK` | `false` | Required for non-AU Anthropic |
| `DATABASE_URL` | Compose default | Case/Session + audit + employee in Postgres; unset → memory |
| `RUNTIME_STORE` / `AUDIT_STORE` | (auto) | `memory` \| `postgres` override |
| `OUTBOX_MODE` | `memory` | `memory` (inline) \| `postgres` (worker) |
| `KB_MODE` | `fixture` | Chat Retriever (`fixture` merges handbook+uploads \| `vector`) |
| `KB_STORE` | `memory` | Registry (`memory` \| `postgres`) |
| `EMBED_MODE` | `stub` | Local deterministic embeddings |
| `CONFLUENCE_MODE` | `mock` | Primary KB connector (`mock` \| `live`) |
| `GOOGLE_DRIVE_MODE` | `mock` | Second KB connector (`mock` \| `live`; prefer service account) |
| `AGENT_EMPTY_RETRIEVE_POLICY` | `refuse` | Or `escalate` |

## Makefile targets

| Target | Action |
| --- | --- |
| `make help` | List targets |
| `make up` / `down` | Compose Postgres+pgvector, S3 mock, Mailpit |
| `make install` / `build` | `pnpm install` / turbo build |
| `make migrate` / `proto` | Schema + demo seed |
| `make dev-api` / `dev-worker` / `dev-portal` | Dev servers |
| `make smoke` / `eval` | Happy-path smoke / grounding + Property pack goldens |
| `make test` / `typecheck` / `check-forbidden` | CI-equivalent checks |

## Forbidden-domain check

```bash
pnpm check:forbidden
# or: make check-forbidden
```

## Auth

Local: `AUTH_MODE=dev` + `DEV_AUTH=1` — portal role switcher / `x-ai-employee-role` (`customer` · `office_admin` · `ops`). See [docs/local-dev.md](./docs/local-dev.md). Clerk (default prod target) or Auth0 seams live in `@ai-employee/foundation-trust` (`createAuthProvider`).

## Source of truth

- Build spec / assumptions / project context live in the Cursor Project store (`docs/ai-employee-foundation-build-spec.md`, `docs/ai-employee-assumptions.md`, `docs/project-context.md`).
- This repo’s runbooks: [docs/local-dev.md](docs/local-dev.md), [docs/trust-plane.md](docs/trust-plane.md), [infra/terraform/README.md](infra/terraform/README.md).
