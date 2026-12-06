# Effect antislop rules

`effect-antislop.mjs` is the vendored Oxlint plugin from the `effect-antislop`
skill (`~/.agents/skills/effect-antislop/oxlint/index.mjs`). Structural rules
live alongside it under `tools/ast-grep/`.

`@ast-grep/cli` is pinned in the root `devDependencies` so the structural rules
run the same binary locally and in CI instead of whatever `ast-grep` a machine
happens to have on `PATH`.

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
pnpm lint:effect       # Oxlint semantic rules (enforced in CI and pnpm check)
pnpm lint:effect:ast   # ast-grep structural rules (enforced in CI and pnpm check)
pnpm test:effect:ast   # ast-grep valid/invalid rule fixtures (enforced in CI and pnpm check)
pnpm test scripts/effect-antislop.test.ts --run  # Oxlint valid/invalid fixtures
```
