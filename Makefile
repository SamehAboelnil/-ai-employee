.PHONY: help up down install build migrate proto eval eval-grounding eval-property test typecheck lint check-forbidden smoke seed \
	demo-customers dev-api dev-worker dev-portal

help:
	@echo "AI Employee — Foundation M0"
	@echo ""
	@echo "Infra"
	@echo "  make up / down       Compose: Postgres+pgvector, S3 mock, Mailpit"
	@echo "  make install         pnpm install"
	@echo "  make build           turbo build"
	@echo "  make migrate         Apply SQL migrations"
	@echo "  make proto / seed    Migrate + demo office + handbook sanity"
	@echo ""
	@echo "Dev processes (three terminals)"
	@echo "  make dev-api         API :3001"
	@echo "  make dev-worker      Worker :3002 (needed when OUTBOX_MODE=postgres)"
	@echo "  make dev-portal      Portal :3000"
	@echo ""
	@echo "Demo"
	@echo "  make demo-customers  Named customer personas → local API (Chat/Live/presence)"
	@echo ""
	@echo "Checks"
	@echo "  make smoke           Happy-path smoke (mock LLM; no AWS)"
	@echo "  make eval            Grounding + Property pack workflow goldens"
	@echo "  make eval-grounding  Foundation cite-or-refuse golden set"
	@echo "  make eval-property   Property Office pack workflow golden set"
	@echo "  make test / typecheck / lint / check-forbidden"
	@echo ""
	@echo "Full walkthrough: docs/local-dev.md"

up:
	docker compose -f infra/compose/docker-compose.yml up -d

down:
	docker compose -f infra/compose/docker-compose.yml down

install:
	pnpm install

build:
	pnpm build

migrate:
	pnpm migrate

proto: migrate
	pnpm proto

seed: proto

dev-api:
	pnpm --filter @ai-employee/api dev

dev-worker:
	pnpm --filter @ai-employee/worker dev

dev-portal:
	pnpm --filter @ai-employee/portal dev

smoke:
	pnpm smoke

# Requires make dev-api (and ideally dev-portal) already running so Chat/Live/presence share the process.
demo-customers:
	DEMO_CUSTOMERS_EXTERNAL_API=1 pnpm demo:customers

eval-grounding:
	pnpm --filter @ai-employee/foundation-agent... build
	pnpm eval:grounding

eval-property:
	pnpm --filter @ai-employee/pack-property-office... build
	pnpm --filter @ai-employee/packs-boot... build
	pnpm eval:property

eval: eval-grounding eval-property

test:
	pnpm test

typecheck:
	pnpm typecheck

lint:
	pnpm lint
	pnpm check:forbidden

check-forbidden:
	pnpm check:forbidden
