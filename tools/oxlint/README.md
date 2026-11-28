# Oxlint local rules

`effect-antislop.mjs` is the executable version of the `effect-antislop` skill
(`~/.agents/skills/effect-antislop/oxlint/index.mjs`). It is vendored so the
rule set is versioned with the repository.

```bash
pnpm lint:effect
```

The config is intentionally separate from `pnpm lint`: the current findings are
documented warnings to burn down, not a gate yet. Enable `--deny-warnings` once
the loop findings are resolved or annotated with narrow disables.
