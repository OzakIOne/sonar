FROM node:24-bookworm-slim AS build

RUN npm install -g pnpm@12.23.0

WORKDIR /app

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/server-effect/package.json apps/server-effect/
COPY packages/contract/package.json packages/contract/
COPY packages/conformance/package.json packages/conformance/
COPY packages/api-client/package.json packages/api-client/
COPY packages/i18n/package.json packages/i18n/

RUN pnpm install --frozen-lockfile --filter "@sonar/web..."

COPY apps/web apps/web
COPY packages/api-client packages/api-client
COPY packages/i18n packages/i18n
COPY docs/spec/contract docs/spec/contract
COPY scripts/build-sw.mjs scripts/build-sw.mjs

RUN pnpm --filter @sonar/web build

FROM node:24-bookworm-slim

WORKDIR /app
COPY --from=build /app/apps/web/.output ./.output

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0

EXPOSE 3000

CMD ["node", ".output/server/index.mjs"]
