# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps

RUN npm install -g pnpm@12.26.0

WORKDIR /app

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/mcp/package.json apps/mcp/
COPY apps/server-effect/package.json apps/server-effect/
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/conformance/package.json packages/conformance/
COPY packages/contract/package.json packages/contract/
COPY packages/i18n/package.json packages/i18n/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store \
  && pnpm install --prod --frozen-lockfile --filter "@sonar/server-effect..."

FROM node:24-bookworm-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN mkdir -p /data && chown -R node:node /app /data

COPY --from=deps --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/apps/server-effect/node_modules ./apps/server-effect/node_modules

COPY --chown=node:node packages/contract packages/contract
COPY --chown=node:node apps/server-effect apps/server-effect
COPY --chown=node:node docs/spec/contract docs/spec/contract

ENV NODE_ENV=production \
    SONAR_HOST=0.0.0.0 \
    SONAR_PORT=8080 \
    SONAR_DATA_DIR=/data \
    SONAR_DB_PATH=/data/sonar.db \
    SONAR_INBOX_DIR=/data/inbox \
    SONAR_LIBRARY_DIR=/data/library \
    SONAR_CACHE_DIR=/data/cache

USER node

EXPOSE 8080
VOLUME ["/data"]
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server-effect/src/main.ts"]
