FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.23.0

WORKDIR /app

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/server-effect/package.json apps/server-effect/
COPY apps/web/package.json apps/web/
COPY packages/contract/package.json packages/contract/
COPY packages/conformance/package.json packages/conformance/

RUN pnpm install --prod --frozen-lockfile --filter "@sonar/server-effect..."

COPY packages/contract packages/contract
COPY apps/server-effect apps/server-effect
COPY docs/spec/contract docs/spec/contract

ENV NODE_ENV=production \
    SONAR_HOST=0.0.0.0 \
    SONAR_PORT=8080 \
    SONAR_DATA_DIR=/data \
    SONAR_DB_PATH=/data/sonar.db \
    SONAR_INBOX_DIR=/data/inbox \
    SONAR_LIBRARY_DIR=/data/library \
    SONAR_CACHE_DIR=/data/cache

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server-effect/src/main.ts"]
