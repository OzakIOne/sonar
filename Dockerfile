# syntax=docker/dockerfile:1

FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS node

FROM mwader/static-ffmpeg:9.1-1@sha256:52d9dd0ea1d6521e6205634f27bb187860b1c5a4bb8f7f1279aded27184ae138 AS ffmpeg

FROM ghcr.io/astral-sh/uv:0.13.13@sha256:b22461f453ec935bce4a4c3f81f6a0b108868936a28d19ba268187a561bb27af AS uv

FROM node AS deps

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
COPY vendor/slayers/effect-debug/package.json vendor/slayers/effect-debug/
COPY vendor/slayers/policy/package.json vendor/slayers/policy/
COPY vendor/slayers/tail-sampling/package.json vendor/slayers/tail-sampling/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store \
  && pnpm install --prod --frozen-lockfile \
    --filter "@sonar/server-effect..." \
    --filter "@sonar/plugin-streamrip..." \
    --filter "@sonar/plugin-yt-dlp..."

FROM node AS runtime

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
  --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
  rm -f /etc/apt/apt.conf.d/docker-clean \
  && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=ffmpeg /ffmpeg /ffprobe /usr/local/bin/
COPY --from=uv /uv /usr/local/bin/uv

WORKDIR /app

RUN install -d -o node -g node /data

COPY --from=deps /app ./

COPY --chmod=u=rwX,go=rX packages/contract packages/contract
COPY --chmod=u=rwX,go=rX apps/server-effect apps/server-effect
COPY --chmod=u=rwX,go=rX docs/spec/contract docs/spec/contract
COPY --chmod=u=rwX,go=rX plugins plugins
COPY --chmod=u=rwX,go=rX vendor/slayers vendor/slayers

ARG SONAR_VERSION=1.0.0
ARG SONAR_COMMIT=dev

LABEL org.opencontainers.image.title="sonar-server" \
      org.opencontainers.image.source="https://github.com/OzakIOne/sonar" \
      org.opencontainers.image.version="${SONAR_VERSION}" \
      org.opencontainers.image.revision="${SONAR_COMMIT}"

ENV NODE_ENV=production \
    SONAR_VERSION=${SONAR_VERSION} \
    SONAR_COMMIT=${SONAR_COMMIT} \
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
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "apps/server-effect/src/main.ts"]
