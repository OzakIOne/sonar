# Effect lint layers

Three checkers cover Effect code, and `pnpm check` plus CI run all three.

| Layer | Tool | Rules | Command |
| --- | --- | --- | --- |
| Structural | ast-grep | `tools/ast-grep/rules/` | `pnpm lint:effect:ast` |
| Semantic | Oxlint JS plugin | `tools/oxlint/effect-antislop.mjs` | `pnpm lint:effect` |
| Type-aware | `@effect/tsgo` presets | `tools/oxlint/effect-tsgo.json` | `pnpm lint:effect:tsgo` |

`@ast-grep/cli` is pinned in the root `devDependencies` so the structural rules
run the same binary locally and in CI instead of whatever `ast-grep` a machine
happens to have on `PATH`.

`effect-antislop.mjs` is the vendored Oxlint plugin from the `effect-antislop`
skill (`~/.agents/skills/effect-antislop/oxlint/index.mjs`). Its options live in
`effect-antislop.json`.

`@effect/tsgo` ships the Effect language service and the Oxlint presets built
from it, which is where the type-aware `effecttsgo/*` rules come from.
`effect-tsgo oxlint` runs the installed Oxlint with the Effect-patched native
binding instead of rewriting files under `node_modules`, which pnpm's store
forbids.

## Pinned versions

Oxlint is pinned to a version `@effect/tsgo` supports: `1.95.0` for
`@effect/tsgo` `0.74.2`, whose window is 1.93.0 to 1.95.0. `effect-tsgo`
refuses to start on any other version, so upgrading Oxlint means upgrading
`@effect/tsgo` in the same change.

## Type-aware rules

`effect-tsgo.json` extends the `correctness` preset and switches five rules
off:

| Rule | Hits today | Why off |
| --- | --- | --- |
| `unstable-api-usage` | 2912 | Reports the `@stability` annotations Effect 4.2 puts on its own API |
| `experimental-api-usage` | 1 | Same, for APIs Effect marks experimental |
| `schema-class-missing-brand` | 21 | Real finding, deferred to [S9-004](../../docs/tickets/S9-004-effect-tsgo-regles-desactivees.md) |
| `missing-return-yield-star` | 5 | Real finding, same ticket |
| `any-unknown-in-error-context` | 17 | Real finding, same ticket |

The `effect-native` preset stays out of the gate. It is a style profile: 5809
hits over 360 files, mostly `prefer-effect-string` and `prefer-effect-array`.
Run `pnpm lint:effect:tsgo:style` on the directory you are changing to read its
advice without blocking the gate.

## Scope

Targets every Effect 4.x package in the repository:

- `apps/server-effect/src` (outer boundaries: `main.ts`, `cli/`, `background/runtime.ts`)
- `apps/web/src` (outer boundary: `main.ts`)
- `packages/api-client/src` (excluding `generated.ts`)

Colocated `*.test.ts` files are excluded from domain/implementation rules.
Custom `Context.Service` names (`ServerConfig`, `BackgroundRuntime`,
`PluginHost`, `Toasts`) are configured in `effect-antislop.json`.

## Commands

```bash
pnpm lint:effect            # Oxlint semantic rules (gate)
pnpm lint:effect:tsgo       # Effect type-aware rules (gate)
pnpm lint:effect:tsgo:style # effect-native style profile (advisory)
pnpm lint:effect:ast        # ast-grep structural rules (gate)
pnpm test:effect:ast        # ast-grep valid/invalid rule fixtures (gate)
pnpm test scripts/effect-antislop.test.ts --run  # Oxlint valid/invalid fixtures
```
