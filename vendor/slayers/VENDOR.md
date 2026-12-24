# Vendored: slayers

Upstream: https://github.com/neolectron/slayers
Commit:   d48c1960c614579500ee5a69210e4e56c14498d7
Vendored: 2026-12-25
License:  MIT

`slayers` is not yet published on npm (`@slayers/*` returns 404). Its packages export raw
`./src/*.ts` sources targeting Effect 4 (`^4.2.0`), matching `vendor/sigil/`.

## Packages

| Directory        | Package                  | Why it is here                                                     |
| ---------------- | ------------------------ | ------------------------------------------------------------------ |
| `effect-debug/`  | `@slayers/effect-debug`  | Span trees in terminal, live dashboard (`:4242`) and MCP in dev    |
| `tail-sampling/` | `@slayers/tail-sampling` | Tail sampling over OTLP exporter (keep errors, slow and marked)    |
| `policy/`        | `@slayers/policy`        | Typed actors, traced `Policy.<name>` spans and `Policy.Required`   |

## Sync

Keep upstream sources unmodified; `vendor/slayers/**` is excluded from `oxfmt`, `oxlint`, and
`vitest`. To refresh:

```sh
git clone --depth 1 https://github.com/neolectron/slayers.git /tmp/slayers
for p in effect-debug tail-sampling policy; do
  rsync -a --delete --exclude='*.test.ts' --exclude='bench' --exclude='dist' --exclude='node_modules' --exclude='tsconfig*.json' /tmp/slayers/packages/$p/ vendor/slayers/$p/
done
git -C /tmp/slayers rev-parse HEAD
```

Strip `devDependencies` (`catalog:` references) and the optional `typescript` peer, then run
`pnpm install` and `pnpm check`.
