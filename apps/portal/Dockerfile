# syntax=docker/dockerfile:1
# Build from repo root:
#   docker build -f apps/portal/Dockerfile -t ai-employee-portal:local .
# ECR (ap-southeast-2): ai-employee-portal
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
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @ai-employee/portal... build

FROM node:${NODE_VERSION} AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
RUN groupadd --system --gid 1001 app \
  && useradd --system --uid 1001 --gid app --create-home app
# Next.js standalone output for monorepo: server lives under apps/portal.
COPY --from=build --chown=app:app /repo/apps/portal/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/portal/.next/static ./apps/portal/.next/static
COPY --from=build --chown=app:app /repo/apps/portal/public ./apps/portal/public
USER app
WORKDIR /app/apps/portal
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
