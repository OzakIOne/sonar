#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

web_port="${SONAR_CHECK_WEB_PORT:-13300}"
server_port="${SONAR_CHECK_SERVER_PORT:-18300}"
suffix="check-full-$$"
data_dir="$(mktemp -d)"

cleanup() {
  docker rm -f "sonar-web-$suffix" "sonar-$suffix" > /dev/null 2>&1 || true
  rm -rf "$data_dir"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }

step "check"
pnpm check
pnpm lint:effect
pnpm lint:effect:tsgo

step "conformance"
pnpm conformance

step "e2e"
pnpm e2e
pnpm e2e:pwa

step "docker"
docker build -t "sonar:$suffix" .
docker build -f apps/web/Dockerfile -t "sonar-web:$suffix" .

docker run -d --name "sonar-web-$suffix" -p "127.0.0.1:$web_port:3000" "sonar-web:$suffix" > /dev/null
curl --retry 15 --retry-all-errors --retry-delay 1 --max-time 2 --retry-max-time 20 -fsS \
  -H 'Accept: text/html' "http://127.0.0.1:$web_port/login" -o /dev/null
curl -fsS "http://127.0.0.1:$web_port/sw.js" -o /dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' -H 'Accept: text/html' "http://127.0.0.1:$web_port/assets/missing.js")" = 404

mkdir -p "$data_dir/inbox" "$data_dir/library" "$data_dir/cache"
SONAR_SECRET="$(openssl rand -hex 32)" docker run -d --name "sonar-$suffix" -e SONAR_SECRET \
  --user "$(id -u):$(id -g)" -p "127.0.0.1:$server_port:8080" -v "$data_dir:/data" "sonar:$suffix" > /dev/null
curl --retry 15 --retry-all-errors --retry-delay 1 --max-time 2 --retry-max-time 20 -fsS \
  "http://127.0.0.1:$server_port/health"
curl -fsS "http://127.0.0.1:$server_port/version"

step "check:full ok"
