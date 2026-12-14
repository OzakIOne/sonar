# Ticket S9-004 — Conformer le code aux règles `effecttsgo` désactivées

Statut : fait. Le 14 décembre 2026, les trois règles repassent en `error` dans `tools/oxlint/effect-tsgo.json` après correction de 104 violations : 37 `schema-class-missing-brand`, 62 `any-unknown-in-error-context`, 5 `missing-return-yield-star`. `pnpm lint:effect:tsgo` affiche « Found 0 warnings and 0 errors ». Aucun `as`, `!`, `any` ni commentaire de désactivation. Preuve de la porte plus bas.

## Objectif

Réactiver dans `tools/oxlint/effect-tsgo.json` les trois règles `@effect/tsgo`
qui signalent du code réellement perfectible, après correction des violations
existantes. La configuration les désactive globalement : tant que la porte ne
les réactive pas, le code nouveau peut les violer sans échec.

## Violations actuelles

| Règle | Occurrences | Nature |
| --- | --- | --- |
| `schema-class-missing-brand` | 21 (37 mesurées à la correction) | `Schema.TaggedError<Self>()` sans second argument de type (marque) |
| `any-unknown-in-error-context` | 17 (62 mesurées à la correction) | `Effect.tryPromise({ catch: (cause) => cause })` et canaux d'erreur `unknown` déclarés |
| `missing-return-yield-star` | 5 | `yield* Effect.fail` en fin de branche dans `apps/server-effect/src/library/query.ts` |

Les comptes initiaux ne couvraient pas tout `apps packages plugins` : la mesure
avec la porte activée, avant correction, donnait 104 occurrences.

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

## Réalisation

Une révision par nature de correction, puis l'activation :

| Révision jj | Contenu |
| --- | --- |
| `pntzltxq` `refactor(server): return failing yields in query compilation` | 5 `return yield* Effect.fail` dans `query.ts` |
| `ooqkymzu` `refactor: brand schema tagged errors` | 37 classes `Schema.TaggedError<Self, { readonly brand: unique symbol }>()` |
| `lwlkpqmp` `refactor(server): type subsonic and plugin hook error channels` | `SubsonicMethodError` (union nommée) remplace `unknown` ; `PluginHookFailed` porte la cause d'un hook ; helper de test générique |
| `wtpxtxnl` `refactor(web): route api failures through ApiFailure` | `catch: (cause) => cause` remplacé par `fetchFailure` (`ApiFailure`) ; `RecapShareFailed` porte la cause du partage |
| `trtymxss` `refactor(web-e2e): type the harness settle error channel` | `Effect.Error<typeof TestHost.settle>` au lieu de `unknown` |
| `wszuxmqs` `refactor(plugins): type yt-dlp action and runner test errors` | `runAction` générique, helper `failureOf` sans `unknown` dans le canal |
| `nvkpoytp` `refactor(plugins): type streamrip error channels` | `RipEffect` porte `MediaError \| DownloadDbError`, `loginStatus` ne peut plus échouer, runners et helpers génériques |
| `tvoypozl` `chore(lint): enable effecttsgo brand, return-yield and error-context rules` | les trois règles en `error`, `tools/oxlint/README.md` à jour |

Comportement inchangé : les messages d'erreur visibles sont les mêmes
(`ApiFailure.code` reprend le code de `SonarApiError`, les hooks de plugin
restent ignorés après journalisation).

## Preuve de la porte

Une violation de chaque règle réintroduite (marque retirée de `RowDecodeError`,
`return` retiré devant un `yield* Effect.fail` de `query.ts`, `unknown` remis
dans `runSql` de `family.test.ts`), puis annulée :

```text
$ pnpm lint:effect:tsgo      # exit 1
  x effecttsgo(schema-class-missing-brand): Add `{ readonly brand: unique symbol }` as the second type argument. ...
  x effecttsgo(any-unknown-in-error-context): This has unknown in the error channel which is not recommended.
  x effecttsgo(missing-return-yield-star): This Effect never succeeds; using `return yield*` ...
Found 0 warnings and 3 errors.

$ pnpm check                 # exit 1
[FAIL(1)] lint+typecheck
Found 0 warnings and 3 errors.
```

`pnpm lint` reste vert sur ces violations : il charge `.oxlintrc.json` sans
`effect-tsgo.json`. La porte est `pnpm lint:effect:tsgo` et l'étape
`lint+typecheck` de `pnpm check` (`.oxlintrc.check.json`).
