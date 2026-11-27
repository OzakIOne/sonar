#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

pnpm --filter @sonar/web build >/dev/null

PORT=3131 HOST=127.0.0.1 node apps/web/.output/server/index.mjs > /tmp/sonar-pwa-server.log 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT

for attempt in $(seq 1 30); do
  if curl -fsS --max-time 2 http://127.0.0.1:3131/login >/dev/null 2>&1; then break; fi
  sleep 1
done

PWA_BASE_URL=http://127.0.0.1:3131 pnpm exec playwright test --config playwright.pwa.config.ts
