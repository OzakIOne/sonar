#!/usr/bin/env bash
set -euo pipefail

version="${NAVIDROME_VERSION:-v0.64.2}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
arena="$root/.arena"
checkout="$arena/navidrome"
binary="$arena/bin/navidrome"

mkdir -p "$arena/bin"

if [ ! -d "$checkout/.git" ]; then
  git clone --depth 1 --branch "$version" https://github.com/navidrome/navidrome.git "$checkout"
else
  git -C "$checkout" fetch --depth 1 origin "refs/tags/$version:refs/tags/$version"
  git -C "$checkout" checkout --detach "$version"
fi

echo "building Navidrome $version (Go via Nix)…"
nix shell nixpkgs#go --command bash -c \
  "cd '$checkout' && GOFLAGS=-buildvcs=false go build -tags=netgo,sqlite_fts5 -o '$binary' ."

"$binary" --version
echo "binary: $binary"
echo "next: run with a config pointing at a copy of the conformance fixtures, then implement the REST contract layer."
