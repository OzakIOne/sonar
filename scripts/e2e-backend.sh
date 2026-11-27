#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dir="/tmp/sonar-web-e2e"
rm -rf "$dir"
mkdir -p "$dir/inbox" "$dir/library" "$dir/cache"
cd "$root"
pnpm conformance:fixtures >/dev/null
cp -R packages/conformance/fixtures/library/. "$dir/inbox/"
exec env \
  SONAR_DATA_DIR="$dir" \
  SONAR_DB_PATH="$dir/sonar.db" \
  SONAR_INBOX_DIR="$dir/inbox" \
  SONAR_LIBRARY_DIR="$dir/library" \
  SONAR_CACHE_DIR="$dir/cache" \
  SONAR_SCROBBLE_OFFLINE=1 \
  SONAR_PORT=8080 \
  node apps/server-effect/src/main.ts
