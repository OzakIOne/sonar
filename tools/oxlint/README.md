# Effect lint layers

Four checkers cover Effect code, and `pnpm check` plus CI run all four.

| Layer | Tool | Rules | Command |
| --- | --- | --- | --- |
| Structural | ast-grep | `tools/ast-grep/rules/` | `pnpm lint:effect:ast` |
| Semantic | Oxlint JS plugin | `tools/oxlint/effect-antislop.mjs` | `pnpm lint:effect` |
| Type-aware | `@effect/tsgo` presets | `tools/oxlint/effect-tsgo.json` | `pnpm lint:effect:tsgo` |
| Anti-slop | Oxlint JS plugin | `tools/oxlint/anti-slop/index.mjs` | `pnpm lint` |

Why these four layers exist, and why their versions are pinned:
[ADR-0024](../../docs/adr/0024-lint-effect-quatre-couches.md).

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

## Anti-slop rules

`tools/oxlint/anti-slop/index.mjs` is a local Oxlint plugin loaded by
`.oxlintrc.json`, so `pnpm lint` enforces it in every package. The rules that
apply only outside tests or layer modules declare that scope in their options.
`scripts/anti-slop.test.ts` runs a valid and an invalid fixture for each rule.

| Category | Enforced by |
| --- | --- |
| Unsafe assertions | `typescript/no-unsafe-type-assertion` plus `anti-slop/no-double-assertion` |
| Unsafe dictionary types | `anti-slop/no-any-dictionary` |
| Module mocking | `anti-slop/no-module-mock` |
| Reflection | `anti-slop/no-reflection` |
| Constructing a service | `anti-slop/no-service-constructor` |
| `any`, `!`, non-typed errors | `typescript/no-explicit-any`, `typescript/no-non-null-assertion`, `effect-antislop/no-handrolled-error-class` |
| Value widening | Not enforced, no failing pattern agreed yet |
| `unknown` annotations, runtime `typeof`, positional object parameters | Not enforced: 241, 81, and 91 sites today. See [S9-005](../../docs/tickets/S9-005-antislop-regles-restantes.md) |

## Scope

Targets every Effect 4.x package in the repository:

- `apps/server-effect/src` (outer boundaries: `main.ts`, `cli/`, `background/runtime.ts`)
- `apps/web/src` (outer boundary: `main.ts`)
- `packages/api-client/src` (excluding `generated.ts`)
- `plugins/streamrip/src` (outer boundary: `runtime.ts`)

Coverage is declared twice and both declarations must name the package:
`pnpm lint:effect` hands the directory to Oxlint, and each rule in
`effect-antislop.json` also carries its own `domainPaths`, `implementationPaths`,
`databasePaths`, `streamPaths` or `paths` list. A rule whose list omits the package
excludes itself, so passing the directory to Oxlint is not enough on its own.

`plugins/streamrip/src` is covered by the semantic anti-slop layer
(`effect-antislop.mjs`) rule by rule, through the same lists as
`apps/server-effect/src`, with one boundary file: `plugins/streamrip/src/runtime.ts`
is excluded from `no-domain-effect-run`, `no-effect-context-reprovide` and
`no-sequential-effect-yield-in-loop`, exactly like
`apps/server-effect/src/background/runtime.ts`. The file builds the service layer
once and provides it to the program it was handed, so capturing and re-providing
that context there is its job, not a domain violation. `plugins/streamrip/plugin.ts`
stays outside the linted directory: it is the process entry point that calls
`Effect.runPromise`.

`no-direct-process-env` covers `plugins/streamrip/src` minus `cli.ts`, a CLI reads
its own environment like `apps/server-effect/src/cli/`, and `config.ts`, the module
whose job is to turn environment variables into `StreamripConfig` like
`apps/server-effect/src/auth/server-config.ts`. `no-fallible-database-promise`
points at `plugins/streamrip/src/database.ts`, the plugin's database module, which
sits at the root of `src/` instead of a `db/` folder.

Two rules keep their single-package scope: `no-sql-in-http-routes` (the plugin
serves no HTTP routes) and `no-effect-sleep-in-web-pages` (the plugin has no UI).
The rules that reach the plugin only partly, and why, are recorded in
[S10-007](../../docs/tickets/S10-007-porte-lint-plugins-effect.md).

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
pnpm test scripts/effect-antislop.test.ts        # Oxlint valid/invalid fixtures
pnpm test scripts/anti-slop.test.ts              # anti-slop valid/invalid fixtures
```
