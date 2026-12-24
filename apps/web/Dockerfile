# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS build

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
COPY vendor/sigil vendor/sigil

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store \
  && pnpm install --frozen-lockfile --filter "@sonar/web..."

COPY apps/web apps/web
COPY packages/api-client packages/api-client
COPY packages/i18n packages/i18n
COPY docs/spec/contract docs/spec/contract
COPY scripts/build-sw.mjs scripts/build-sw.mjs

RUN pnpm --filter @sonar/web build

FROM caddy:2-alpine

COPY --from=build /app/apps/web/.output/public /srv
COPY apps/web/Caddyfile /etc/caddy/Caddyfile

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget --spider -q http://127.0.0.1:3000/ || exit 1
