# AI Employee — Foundation M0

Named digital employee on **portal** (+ SMS/email stubs), grounded on a **KB** with **cite-or-refuse**, HITL takeover, and append-only audit — **no Property/PMS**.

Locked stack: TypeScript (Node 22) · Fastify `api` · worker · Next.js `portal` · Postgres+pgvector · Docker Compose · Bedrock Claude (Sydney) behind `LlmGateway` (**mock locally**).

## Freezes

1. Foundation only — channels + KB + generic agent.  
2. No Property/PMS/arrears under `packages/foundation-*`.  
3. ToolBus stays five tools.  
4. Portal stays thin.  
5. Domain packs live under `packs/` (Property Office scaffold exists); Foundation stays pack-free until an app calls `registerPack`.  
6. WhatsApp may slip; SMS+email+portal still exit. Twilio sandbox optional: [docs/whatsapp-bsp-spike.md](docs/whatsapp-bsp-spike.md) + [docs/local-dev.md](docs/local-dev.md) §E (stub when `TWILIO_*` unset).

## Quick start (local — proven path)

Full walkthrough: **[docs/local-dev.md](docs/local-dev.md)**

```bash
pnpm install
cp .env.example .env          # LLM_MODE=mock, fixture KB, stub channels, DATABASE_URL
make up                       # Postgres+pgvector, S3 mock, Mailpit
pnpm build
make migrate                  # cases/messages/audit_events/outbox (+ KB)
make proto                    # demo office + handbook sanity (seeds Postgres when URL set)
pnpm --filter @ai-employee/api dev
pnpm --filter @ai-employee/worker dev
pnpm --filter @ai-employee/portal dev
make smoke                    # grounded + refuse + takeover audit (no AWS; uses Postgres if DATABASE_URL set)
make eval                     # golden cite-or-refuse set (fixture KB + mock LLM)
```

- Portal: http://localhost:3000 (Customer · Office Admin · Ops)  
- API: http://localhost:3001/healthz  
- Worker: http://localhost:3002/healthz  
- Mailpit: http://localhost:8025 · S3 mock: http://localhost:9090  

## Repo layout

```
apps/api          Fastify — REST + GenericAgent.turn + webhooks
apps/worker       Outbox poll → ChannelAdapters (+ /healthz)
apps/portal       Next.js (Hire · KB · Chat · Live · Audit)
packages/foundation-*   contracts, db, agent, knowledge, llm, audit, channels, trust
packs/property-office   M1-V Property Office pack (stub PMS; not in foundation)
infra/compose     Postgres+pgvector, S3 mock, Mailpit
infra/terraform   AU staging (ECS/RDS/S3/Secrets) — see docs/staging-deploy.md
evals/grounding   Golden Q&A + `pnpm eval` harness
docs/local-dev.md Exact local demo commands
docs/staging-deploy.md  Terraform apply/destroy runbook (needs AWS; CI does not apply)
docs/evals.md     Grounding eval how-to
docs/trust-plane.md  AU residency, secrets naming, subprocessors, meters
scripts/m0-smoke.mjs  Happy-path smoke without AWS
```

## Demo curls

```bash
OFFICE=11111111-1111-4111-8111-111111111111

# Grounded FAQ (citations)
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -d '{"message":"What are your office hours?"}' | jq .

# Refuse
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/chat" \
  -H 'content-type: application/json' \
  -d '{"message":"What is the CEO sandwich preference xyzzy?"}' | jq .

# SMS stub (unsigned when WEBHOOK_SECRET / TWILIO_AUTH_TOKEN unset)
curl -s -X POST "http://localhost:3001/v1/webhooks/twilio" \
  -H 'content-type: application/json' \
  -d "{\"MessageSid\":\"SM1\",\"From\":\"+61400000000\",\"Body\":\"What are your office hours?\",\"OfficeId\":\"$OFFICE\"}" | jq .

# Rough per-office cost meters (tokens + messages)
curl -s "http://localhost:3001/v1/offices/$OFFICE/cost-meters" | jq .
```

After chat, takeover + audit:

```bash
CASE=<caseId>
curl -s -X POST "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/takeover" \
  -H 'content-type: application/json' -d '{"actor":"office-admin"}' | jq .
curl -s "http://localhost:3001/v1/offices/$OFFICE/cases/$CASE/audit" | jq .
```

## Config defaults (local)

| Env | Default | Notes |
| --- | --- | --- |
| `LLM_MODE` | `mock` | `mock` · `bedrock` · `anthropic` |
| `LLM_ALLOW_NON_AU_FALLBACK` | `false` | Required for non-AU Anthropic |
| `DATABASE_URL` | Compose default | Case/Session + audit + employee in Postgres; unset → memory |
| `RUNTIME_STORE` | (auto) | `memory` \| `postgres` override for Case/Session store |
| `AUDIT_STORE` | (auto) | `memory` \| `postgres` override for audit/activity |
| `KB_MODE` | `fixture` | Chat Retriever (`fixture` \| `vector`) |
| `KB_STORE` | `memory` | Registry (`memory` \| `postgres`) |
| `EMBED_MODE` | `stub` | Local deterministic embeddings |
| `CONFLUENCE_MODE` | `mock` | Primary KB connector (`mock` \| `live`) |
| `GOOGLE_DRIVE_MODE` | `mock` | Second KB connector (`mock` \| `live`; prefer service account) |
| `AGENT_EMPTY_RETRIEVE_POLICY` | `refuse` | Or `escalate` |

## Forbidden-domain check

```bash
pnpm check:forbidden
```

## Auth

Local: `AUTH_MODE=dev` + `DEV_AUTH=1` — portal role switcher / `x-ai-employee-role` (`customer` · `office_admin` · `ops`). See [docs/local-dev.md](./docs/local-dev.md). Clerk (default prod target) or Auth0 seams live in `@ai-employee/foundation-trust` (`createAuthProvider`).

## Source of truth

Build spec (project store): `docs/ai-employee-foundation-build-spec.md`
