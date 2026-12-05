#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
base_url="${SONAR_BASE_URL:?SONAR_BASE_URL of a fresh disposable backend is required}"
base_url="${base_url%/}"
random_secret() {
  node -e 'process.stdout.write(require("node:crypto").randomBytes(18).toString("base64url"))'
}
owner_password="$(random_secret)"
member_password="$(random_secret)"

work_dir="$(mktemp -d "${TMPDIR:-/tmp}/sonar-subsonic-smoke.XXXXXX")"
trap 'rm -rf "$work_dir"' EXIT
owner_jar="$work_dir/owner.cookies"
member_jar="$work_dir/member.cookies"

json_field() {
  node -e '
    let input = "";
    process.stdin.on("data", (chunk) => (input += chunk)).on("end", () => {
      const value = process.argv[1].split(".").reduce((node, key) => node?.[key], JSON.parse(input));
      if (value === undefined) {
        process.stderr.write(`missing ${process.argv[1]}\n`);
        process.exit(1);
      }
      process.stdout.write(String(value));
    });
  ' "$1"
}

api() {
  local jar="$1" csrf="$2" method="$3" path="$4" body="${5:-}"
  local arguments=(--silent --show-error --fail-with-body --cookie "$jar" --cookie-jar "$jar" --request "$method")
  if [[ -n "$csrf" ]]; then arguments+=(--header "x-sonar-csrf: $csrf"); fi
  if [[ -z "$body" ]]; then
    curl "${arguments[@]}" "$base_url$path"
    return
  fi
  printf '%s' "$body" | curl "${arguments[@]}" --header 'content-type: application/json' --data-binary @- "$base_url$path"
}

subsonic() {
  local method="$1"
  shift
  printf '%s' "$owner_key" | curl --silent --show-error --fail-with-body --get \
    --data f=json --data-urlencode apiKey@- "$@" "$base_url/rest/$method"
}

setup="$(api "$owner_jar" "" POST /api/v1/auth/setup "{\"username\":\"owner\",\"password\":\"$owner_password\"}")"
owner_csrf="$(json_field csrfToken <<<"$setup")"
api "$owner_jar" "$owner_csrf" POST '/api/v1/library/scan?wait=true' >/dev/null
owner_key="$(api "$owner_jar" "$owner_csrf" PUT /api/v1/settings/subsonic | json_field password)"
api "$owner_jar" "$owner_csrf" POST /api/v1/users "{\"username\":\"member\",\"password\":\"$member_password\"}" >/dev/null
member_login="$(api "$member_jar" "" POST /api/v1/auth/login "{\"username\":\"member\",\"password\":\"$member_password\"}")"
member_csrf="$(json_field csrfToken <<<"$member_login")"
member_key="$(api "$member_jar" "$member_csrf" PUT /api/v1/settings/subsonic | json_field password)"

album_tag="$(api "$owner_jar" "$owner_csrf" POST /api/v1/tags '{"facet":"genre","slug":"synthwave","name":"Synthwave"}' | json_field id)"
track_tag="$(api "$owner_jar" "$owner_csrf" POST /api/v1/tags '{"facet":"genre","slug":"chanson","name":"Chanson & Pop <fr>"}' | json_field id)"
albums="$(subsonic getAlbumList2 --data type=alphabeticalByName)"
first_album="$(json_field subsonic-response.albumList2.album.0.id <<<"$albums")"
second_album="$(json_field subsonic-response.albumList2.album.1.id <<<"$albums")"
first_track="$(subsonic getAlbum --data-urlencode "id=$first_album" | json_field subsonic-response.album.song.0.id)"
api "$owner_jar" "$owner_csrf" PUT "/api/v1/albums/$second_album/tags" "{\"assertions\":[{\"tagId\":\"$album_tag\",\"value\":null}]}" >/dev/null
api "$owner_jar" "$owner_csrf" PUT "/api/v1/tracks/$first_track/tags" "{\"assertions\":[{\"tagId\":\"$track_tag\",\"value\":null}]}" >/dev/null

export SUBSONIC_BASE_URL="$base_url"
export SUBSONIC_OWNER=owner SUBSONIC_OWNER_PASSWORD="$owner_key" SUBSONIC_OWNER_LOGIN_PASSWORD="$owner_password"
export SUBSONIC_MEMBER=member SUBSONIC_MEMBER_PASSWORD="$member_key"

status=0
(cd "$work_dir" && uvx --exclude-newer 2026-12-05T00:00:00Z --with py-opensonic==11.0.0 python -I "$root/scripts/subsonic-clients/py-opensonic-smoke.py") || status=1
(cd "$root/scripts/subsonic-clients/go-subsonic" && nix shell nixpkgs#go --command go run .) || status=1
exit "$status"
