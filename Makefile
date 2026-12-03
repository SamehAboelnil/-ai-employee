.PHONY: up down migrate proto eval test typecheck lint check-forbidden smoke seed

up:
	docker compose -f infra/compose/docker-compose.yml up -d

down:
	docker compose -f infra/compose/docker-compose.yml down

migrate:
	pnpm migrate

proto: migrate
	pnpm proto

seed: proto

smoke:
	pnpm smoke

eval:
	@echo "Grounding eval harness — wire golden set in evals/grounding (M0 later)"
	@ls evals/grounding || true

test:
	pnpm test

typecheck:
	pnpm typecheck

lint:
	pnpm lint
	pnpm check:forbidden

check-forbidden:
	pnpm check:forbidden
