# Vendored: sigil

Upstream: https://github.com/neolectron/sigil
Commit:   1570db03bc062b9e942a3a55be0c0e3abcaa0a90
Vendored: 2026-12-17

`sigil` is not published to npm: every package is `"private": true` and its
`exports` point at raw `./src/*.ts`, with siblings wired through `workspace:*`.
Git-hosted installs stopped shipping `src` when upstream added `files: ["dist"]`
for its pkg.pr.new builds, so the packages live in this workspace as-is.

## Packages

| Directory          | Package          | Why it is here                             |
| ------------------ | ---------------- | ------------------------------------------ |
| `sigil/`           | `sigil`          | signals, machines, router, server, SSR      |
| `style/`           | `@sigil/style`   | the design system (yumcss presets, `css`) |
| `terminal/`        | `@sigil/terminal`| hard peer of `@sigil/style`                |
| `vite/`            | `@sigil/vite`    | the Vite plugin: JSX, atomic CSS, server     |
| `kit/`             | `@sigil/kit`     | `Dialog` and `Tabs` machines               |
| `devtools/`        | `@sigil/devtools`| in-page devtools panel                     |
| `design/`          | `@sigil/design`  | shared design tokens for package internals |

## Sync

Keep every file byte-identical to upstream; the whole tree is excluded from
`oxfmt`, `oxlint`, `knip`, `vitest` and `tsrs`, so a re-copy never drags
Sonar's formatting into upstream code. To update:

```sh
git clone --depth 1 https://github.com/neolectron/sigil.git /tmp/sigil
for p in sigil style terminal vite kit devtools design; do
  rsync -a --delete /tmp/sigil/packages/$p/ vendor/sigil/$p/
done
git -C /tmp/sigil rev-parse HEAD   # put it in the header above
```

then `pnpm install` and `pnpm check`.
