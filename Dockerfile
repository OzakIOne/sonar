# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps

RUN npm install -g pnpm@12.30.1

WORKDIR /app

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY patches patches
COPY apps/mcp/package.json apps/mcp/
COPY apps/server-effect/package.json apps/server-effect/
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/conformance/package.json packages/conformance/
COPY packages/contract/package.json packages/contract/
COPY packages/i18n/package.json packages/i18n/
COPY packages/web-e2e/package.json packages/web-e2e/
COPY plugins/streamrip/package.json plugins/streamrip/
COPY plugins/yt-dlp/package.json plugins/yt-dlp/
COPY vendor/slayers vendor/slayers

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store \
  && pnpm install --prod --frozen-lockfile \
    --filter "@sonar/server-effect..." \
    --filter "@sonar/plugin-streamrip..." \
    --filter "@sonar/plugin-yt-dlp..."

FROM node:24-bookworm-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.13.13 /uv /usr/local/bin/uv

WORKDIR /app

RUN mkdir -p /data && chown node:node /data

COPY --from=deps /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/server-effect/node_modules ./apps/server-effect/node_modules
COPY --from=deps /app/plugins/streamrip/node_modules ./plugins/streamrip/node_modules
COPY --from=deps /app/plugins/yt-dlp/node_modules ./plugins/yt-dlp/node_modules

COPY --chmod=u=rwX,go=rX packages/contract packages/contract
COPY --chmod=u=rwX,go=rX apps/server-effect apps/server-effect
COPY --chmod=u=rwX,go=rX docs/spec/contract docs/spec/contract
COPY --chmod=u=rwX,go=rX plugins plugins
COPY --chmod=u=rwX,go=rX vendor/slayers vendor/slayers
COPY --from=deps /app/vendor/slayers/effect-debug/node_modules ./vendor/slayers/effect-debug/node_modules
COPY --from=deps /app/vendor/slayers/policy/node_modules ./vendor/slayers/policy/node_modules
COPY --from=deps /app/vendor/slayers/tail-sampling/node_modules ./vendor/slayers/tail-sampling/node_modules

ENV NODE_ENV=production \
    SONAR_HOST=0.0.0.0 \
    SONAR_PORT=8080 \
    SONAR_DATA_DIR=/data \
    SONAR_DB_PATH=/data/sonar.db \
    SONAR_CACHE_DIR=/data/cache \
    SONAR_PLUGINS_DIR=/app/plugins

USER node

EXPOSE 8080
VOLUME ["/data"]
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server-effect/src/main.ts"]
