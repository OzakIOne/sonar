#!/usr/bin/env bash
set -euo pipefail

sonar_url="${SONAR_URL:-http://127.0.0.1:8080}"
sonar_url="${sonar_url%/}"
api_token="${SONAR_API_TOKEN:?SONAR_API_TOKEN is required}"

if (( ${#api_token} < 24 )); then
  printf 'SONAR_API_TOKEN must be at least 24 characters\n' >&2
  exit 2
fi

full=false
for argument in "$@"; do
  case "$argument" in
    --full) full=true ;;
    *)
      printf 'Usage: %s [--full]\n' "$0" >&2
      exit 2
      ;;
  esac
done

payload='{}'
if [[ "$full" == "true" ]]; then
  payload='{"full":true}'
fi

response_file="$(mktemp)"
trap 'rm -f "$response_file"' EXIT

status="$(curl --silent --show-error \
  --output "$response_file" \
  --write-out '%{http_code}' \
  --request POST \
  --header "Authorization: Bearer ${api_token}" \
  --header 'Content-Type: application/json' \
  --data "$payload" \
  "${sonar_url}/api/v1/library/scan?wait=true")"

cat "$response_file"

if (( status >= 400 )); then
  exit 1
fi
