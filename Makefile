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
	pnpm --filter @ai-employee/foundation-agent... build
	pnpm eval

test:
	pnpm test

typecheck:
	pnpm typecheck

lint:
	pnpm lint
	pnpm check:forbidden

check-forbidden:
	pnpm check:forbidden
