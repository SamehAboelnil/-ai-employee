# syntax=docker/dockerfile:1
# Build from repo root:
#   docker build -f apps/api/Dockerfile -t ai-employee-api:local .
# ECR (ap-southeast-2): ai-employee-api
ARG NODE_VERSION=22-bookworm-slim

FROM node:${NODE_VERSION} AS base
WORKDIR /repo
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc turbo.json tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
COPY packs ./packs
COPY evals ./evals
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @ai-employee/api... build
# Portable prod tree with workspace packages resolved.
RUN pnpm --filter @ai-employee/api --prod deploy /out

FROM node:${NODE_VERSION} AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV API_HOST=0.0.0.0
# ECS/Terraform sets PORT; local defaults match Compose.
ENV PORT=3001
ENV API_PORT=3001
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 1001 app \
  && useradd --system --uid 1001 --gid app --create-home app
COPY --from=build --chown=app:app /out ./
# SQL migrations for optional one-shot migrate via foundation-db.
COPY --from=build --chown=app:app /repo/packages/foundation-db/src/migrations ./migrations
USER app
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||process.env.PORT||3001)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
