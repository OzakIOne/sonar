# Ticket S9-004 — Conformer le code aux règles `effecttsgo` désactivées

## Objectif

Réactiver dans `tools/oxlint/effect-tsgo.json` les trois règles `@effect/tsgo`
qui signalent du code réellement perfectible, après correction des violations
existantes. La configuration les désactive globalement : tant que la porte ne
les réactive pas, le code nouveau peut les violer sans échec.

## Violations actuelles

| Règle | Occurrences | Nature |
| --- | --- | --- |
| `schema-class-missing-brand` | 21 | `Schema.TaggedError<Self>()` sans second argument de type (marque) |
| `any-unknown-in-error-context` | 17 | `Effect.tryPromise({ catch: (cause) => cause })` et canaux d'erreur `unknown` déclarés |
| `missing-return-yield-star` | 5 | `yield* Effect.fail` en fin de branche dans `apps/server-effect/src/library/query.ts` |

## Hors périmètre

- `unstable-api-usage` (2912) et `experimental-api-usage` (1) restent désactivées : elles signalent les annotations `@stability` d'Effect 4.2 lui-même, pas le code du dépôt. À réévaluer quand Effect stabilise ses API.
- Le profil `effect-native` (style, 5809 occurrences) : il reste hors porte et se consulte avec `pnpm lint:effect:tsgo:style`.

## Dépendances

- `tools/oxlint/effect-tsgo.json`
- `@effect/tsgo` 0.74.2 (oxlint épinglé 1.95.0)

## Critères d'acceptation

1. Les trois règles repassent en `error` dans `tools/oxlint/effect-tsgo.json`.
2. `pnpm lint:effect:tsgo` retourne 0 erreur et 0 warning.
3. Chaque canal d'erreur remplacé est un `Schema.TaggedError` nommé, pas un `unknown` réemballé.
4. `pnpm check` reste vert.

## Commande de vérification

```bash
pnpm lint:effect:tsgo && pnpm check
```
