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

Oxlint is pinned to a version `@effect/tsgo` supports: `package.json` holds the
exact pair. `effect-tsgo` refuses to start on any other version, so upgrading
Oxlint means upgrading `@effect/tsgo` in the same change.

## Type-aware rules

`effect-tsgo.json` extends the `correctness` preset and switches two rules
off:

| Rule | Hits today | Why off |
| --- | --- | --- |
| `unstable-api-usage` | 2912 | Reports the `@stability` annotations Effect 4.2 puts on its own API |
| `experimental-api-usage` | 1 | Same, for APIs Effect marks experimental |

Three rules are raised from the preset's `warn` to `error`, with no hits left
after [S9-004](../../docs/tickets/S9-004-effect-tsgo-regles-desactivees.md):

| Rule | What it asks for |
| --- | --- |
| `schema-class-missing-brand` | `Schema.TaggedError<Self, { readonly brand: unique symbol }>()`, so two errors with the same fields stay distinct types |
| `missing-return-yield-star` | `return yield* Effect.fail(...)` when a branch ends in an Effect that never succeeds |
| `any-unknown-in-error-context` | A named error type, never `unknown`, in an Effect error channel: wrap a caught cause in a `Schema.TaggedError` with `cause: Schema.Defect()`, or keep the error type generic in helpers |

These rules run in `pnpm lint:effect:tsgo` and in the `lint+typecheck` step of
`pnpm check`, which loads `.oxlintrc.check.json`. `pnpm lint` loads only
`.oxlintrc.json` and does not run them.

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
| Runtime `typeof` | `anti-slop/no-runtime-typeof` |
| `unknown` types | `anti-slop/no-unknown-annotation` |
| Three or more positional parameters | `anti-slop/no-object-parameters` |

The three rules [S9-005](../../docs/tickets/S9-005-antislop-regles-restantes.md) added skip
`*.test.ts`, `test-helpers.ts` and `/test/` files, where probing raw responses is the point. Each
has a narrow allowance, and nothing else is excluded:

- `no-runtime-typeof` bans `typeof x === "..."` and its `!==`, `==`, `!=` forms. Comparing to
  `"undefined"` stays allowed: it probes a global that may not exist, such as `window`. Decode the
  value with a Schema at its boundary, fix the type inside trusted code, or use a `Predicate` guard
  from `effect`.
- `no-unknown-annotation` bans the `unknown` keyword anywhere in a type, error channels included.
  Two forms stay allowed because they are the boundary: a direct type argument of a `Schema.*`
  type (`<S extends Schema.Decoder<unknown, never>>`), and a parameter typed `unknown` that the
  same function passes to a `Schema.*` call. JSON that code walks loosely is typed `Schema.Json`,
  decoded by the `Schema.Json` codec. `packages/api-client/src/generated.ts` and
  `generated.types.d.ts` are generated and stay under `ignorePatterns`.
- `no-object-parameters` bans a function, function type or method signature that declares three
  or more parameters. A callback passed straight to a call is allowed, because the callee owns its
  shape (`items.reduce((sum, item, index) => ...)`). Take one object instead.

## Event-loop rules

The server has one thread and one SQLite connection, so one blocking call or one
slow transaction delays every request. Three `effect-antislop` rules cover that:

| Rule | What it refuses |
| --- | --- |
| `no-second-database-connection` | Importing a SQLite driver or `db/database.ts` outside the modules that own the connection. Two connections in one process block the event loop on each other's lock |
| `no-slow-work-in-transaction` | Network, file, promise, sleep or lock waits inside `withTransaction` |
| `no-blocking-node-call` | A `node:*` function ending in `Sync` called inside a function. Startup code and commands may use them; `hkdfSync` is allowed because it only derives a short key |

`no-slow-work-in-transaction` follows helpers declared in the same file. It does
not see a slow helper imported from another file.

No rule catches a check followed by a write in two queries, such as "no scan is
running" then "create a scan". Write it as one statement
(`INSERT … SELECT … WHERE NOT EXISTS … RETURNING`), as `claimScanJob` and
`insertFirstOwner` do, and test it with simultaneous calls.

## Scope

The four layers take their scope from the filesystem, not from a list of
packages. `pnpm lint:effect` hands `apps`, `packages` and `plugins` to Oxlint,
and each rule in `effect-antislop.json` matches `/src/`. A new package or plugin
is covered the moment its source lands under `<group>/<name>/src`.

`scripts/effect-antislop.test.ts` reads the same filesystem: it lists every
`apps|packages|plugins/*/src` root and requires `no-throw-in-effect-gen` to fire
in each one. Narrowing a rule back to named packages makes that test fail with
the root that lost its coverage. That failure is what
[S18-007](../../docs/tickets/S18-007-porte-lint-plugins-effect.md) recorded
twice: the directory was handed to Oxlint, and the rule's own path list left the
package out, so the gate stayed green over unlinted source.

Two rules keep a narrower match on purpose. `no-handrolled-error-class` matches
`/apps/server-effect/src/` and `/plugins/`, because the web client does not build
its own error classes. `no-sql-in-http-routes` matches
`/apps/server-effect/src/http/`.

Boundary files are excluded by name, because the reported pattern is their job:

- `no-domain-effect-run`, `no-effect-context-reprovide` and
  `no-sequential-effect-yield-in-loop` skip the files that build and run the
  service layer: `apps/server-effect/src/main.ts`, its `cli/`,
  `background/runtime.ts`, `apps/web/src/main.ts`,
  `apps/web/src/lib/machine-runtime.ts` and `plugins/streamrip/src/runtime.ts`.
  `plugins/streamrip/plugin.ts` stays outside the linted directory: it is the
  process entry point that calls `Effect.runPromise`.
- `no-direct-process-env` skips the modules whose job is to turn the environment
  into a typed configuration: `apps/server-effect/src/auth/server-config.ts`,
  `apps/server-effect/src/cli/`, `plugins/streamrip/src/config.ts`,
  `plugins/streamrip/src/cli.ts` and `plugins/yt-dlp/src/config.ts`. It also skips `apps/mcp/src/main.ts`,
  `apps/mcp/src/http.ts` (both parse `process.env` with a `Schema` before
  anything else runs) and `packages/conformance/src`, a harness driven by
  `SONAR_*` variables. Covering those three gave 14 hits of this one rule, 12 in
  the harness and 2 in the MCP entry points, and no hits of any other rule.
- `no-fallible-database-promise` points at `plugins/streamrip/src/database.ts`,
  the plugin's database module, which sits at the root of `src/` instead of a
  `db/` folder.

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
