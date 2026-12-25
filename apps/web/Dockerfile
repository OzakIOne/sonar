# syntax=docker/dockerfile:1

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build

RUN npm install -g pnpm@12.30.1

WORKDIR /app

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY patches patches
COPY apps/mcp/package.json apps/mcp/
COPY apps/server-effect/package.json apps/server-effect/
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/conformance/package.json packages/conformance/
COPY packages/contract/package.json packages/contract/
COPY packages/i18n/package.json packages/i18n/
COPY packages/web-e2e/package.json packages/web-e2e/
COPY vendor/sigil/design/package.json vendor/sigil/design/
COPY vendor/sigil/devtools/package.json vendor/sigil/devtools/
COPY vendor/sigil/kit/package.json vendor/sigil/kit/
COPY vendor/sigil/sigil/package.json vendor/sigil/sigil/
COPY vendor/sigil/style/package.json vendor/sigil/style/
COPY vendor/sigil/terminal/package.json vendor/sigil/terminal/
COPY vendor/sigil/vite/package.json vendor/sigil/vite/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store \
  && pnpm install --frozen-lockfile --filter "@sonar/web..."

COPY vendor/sigil vendor/sigil
COPY apps/web apps/web
COPY packages/api-client packages/api-client
COPY packages/i18n packages/i18n
COPY docs/spec/contract docs/spec/contract
COPY scripts/build-sw.mjs scripts/build-sw.mjs

RUN pnpm --filter @sonar/web build

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

RUN apk upgrade --no-cache

COPY --from=build /app/apps/web/.output/public /srv
COPY apps/web/Caddyfile /etc/caddy/Caddyfile

ENV XDG_CONFIG_HOME=/tmp/caddy-config \
    XDG_DATA_HOME=/tmp/caddy-data

USER nobody

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget --spider -q http://127.0.0.1:3000/ || exit 1
