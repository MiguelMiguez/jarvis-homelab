# syntax=docker/dockerfile:1
# JARVIS API image (infra/compose/core). Build from the repository root:
#   docker build -f apps/api/Dockerfile --target runtime -t jarvis/api:<tag> .
#   docker build -f apps/api/Dockerfile --target migrate -t jarvis/api-migrate:<tag> .
# Same pinned base as compose.dev.yaml. Never use "latest".
ARG NODE_IMAGE=node:24.24.0-trixie-slim

# ---------------------------------------------------------------------------
# build: install with the lockfile, generate Prisma Client, compile, prune to production deps.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true
WORKDIR /repo

# Manifests first, so dependency layers are cached across source changes.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
RUN corepack enable \
 && pnpm install --frozen-lockfile --filter @jarvis/api --ignore-scripts

COPY apps/api/ apps/api/
# Explicit, reviewed build scripts only (allowBuilds in pnpm-workspace.yaml): Prisma engines.
RUN pnpm rebuild --filter @jarvis/api prisma @prisma/engines \
 && pnpm --filter @jarvis/api exec prisma generate \
 && pnpm --filter @jarvis/api exec nest build \
 && pnpm --filter @jarvis/api deploy --prod --ignore-scripts /prod/api \
 && cp -r apps/api/dist /prod/api/dist \
 # Prisma ships a query compiler per database: keep PostgreSQL only (~50 MB less). Dependency source maps too.
 && find /prod/api/node_modules/.pnpm -path '*/@prisma/client/runtime/*' \
      \( -name '*.mysql.*' -o -name '*.sqlite.*' -o -name '*.sqlserver.*' -o -name '*.cockroachdb.*' \) -delete \
 && find /prod/api/node_modules -name '*.map' -delete

# ---------------------------------------------------------------------------
# migrate: one-shot "prisma migrate deploy" (ADR-0023). Not part of the API image.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS migrate
ENV NODE_ENV=production
# pnpm links are relative (apps/api/node_modules → ../../../node_modules/.pnpm): keep the layout.
WORKDIR /repo/apps/api
COPY --from=build --chown=root:root /repo/node_modules /repo/node_modules
COPY --from=build --chown=root:root /repo/apps/api/node_modules ./node_modules
COPY --from=build --chown=root:root /repo/apps/api/package.json /repo/apps/api/prisma.config.ts ./
COPY --from=build --chown=root:root /repo/apps/api/prisma ./prisma
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

# ---------------------------------------------------------------------------
# runtime: compiled API + production dependencies only. Non-root, read-only friendly.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ARG VERSION=dev
LABEL org.opencontainers.image.title="jarvis-api" \
      org.opencontainers.image.description="JARVIS homelab API (NestJS)" \
      org.opencontainers.image.version="${VERSION}"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
WORKDIR /app
# Files owned by root and not writable by the runtime user: the app cannot modify its own code.
# Only what runs: compiled code, production dependencies and the manifest ("type": "module").
COPY --from=build --chown=root:root /prod/api/package.json ./
COPY --from=build --chown=root:root /prod/api/node_modules ./node_modules
COPY --from=build --chown=root:root /prod/api/dist ./dist
USER node
EXPOSE 3000
# Same contract as infra/compose/core (liveness, no auth, no dependencies).
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
