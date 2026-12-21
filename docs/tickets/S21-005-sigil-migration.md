# Ticket S21-005 — Migration du client web vers `neolectron/sigil`

Statut : fait, sauf le critère 2. `apps/web` ne dépend plus de `effect/ui` ni de `@typeonce/effect-machine`, et Sigil est vendoré dans `vendor/sigil/` au commit épinglé. Restent `apps/web/src/styles/*.css` (`tokens`, `player`), réimportés par `main.ts` en `68a3561e` ; `equalizer` est porté dans `settings-equalizer.ts`, `compat` dans les globals du preset (`shared-globals.ts`) et dans `playing-bars.ts`, l’aide des raccourcis du lecteur dans `player-help.ts`, le corps du panneau des paroles dans `lyrics-panel.ts`. Le reste se porte fichier par fichier, et [`scripts/code-conventions.test.ts`](../../scripts/code-conventions.test.ts) interdit tout nouveau CSS manuel et toute ligne de plus. Le patch `patches/happy-dom@21.0.4.patch` rend `Range.deleteContents` linéaire quand le début et la fin partagent le même parent, cas de `clearBetween` dans Sigil : sans lui, vider 2 000 lignes prend 20 s sous happy-dom et les tests du lecteur expirent sous charge ; [`happy-dom-range.test.ts`](../../apps/web/src/happy-dom-range.test.ts) en garde la sémantique et le temps.

## Objectif

Migrer l'intégralité de `apps/web` de `effect/ui` + `@typeonce/effect-machine` + CSS maison vers `neolectron/sigil` (`sigil`, `@sigil/kit`, `@sigil/style`, `@sigil/vite`, `@sigil/devtools`) en SPA client-only avec le builder typé `h`.

## Hors périmètre

- Activation de `sigil/server` (SSR).
- Changements dans `apps/server-effect`, `docs/spec/contract/openapi.yaml` ou `packages/contract/db/schema.sql`.

## Dépendances

- [ADR-0029](../adr/0029-client-sigil.md)
- [Spec S21-sigil-migration](../spec/features/S21-sigil-migration.md)

## Critères d'acceptation

1. `apps/web/package.json` installe `sigil`, `@sigil/kit`, `@sigil/style`, `@sigil/vite`, `@sigil/devtools` épinglés sur le commit SHA `1570db03bc062b9e942a3a55be0c0e3abcaa0a90`, et retire `@effect/ui-devtools` et `@typeonce/effect-machine`.
2. `apps/web/src/design.ts` définit le preset `@sigil/style` complet (tokens, 7 thèmes, media queries, globals) compilé par `sigil({ style: css })` dans `apps/web/vite.config.ts`, et `apps/web/src/styles/` est supprimé.
3. Les machines client (`connectivity-machine.ts`, `handoff-machine.ts`, `player-lifecycle-machine.ts`) et `machine-runtime.ts` tournent sur `sigil/machine`.
4. Le routeur (`app-route.ts`), le shell (`app.ts`), le point d'entrée (`main.ts`), tous les composants et toutes les pages utilisent `sigil/dom`, `sigil/render`, `sigil/router`, `sigil/machine`, `sigil/query`, `@sigil/kit` et `@sigil/style` sans aucune importation de `effect/ui`.
5. Tous les tests Vitest dans `apps/web` sont migrés et verts ; `pnpm check` et `pnpm --filter @sonar/web build` passent sans erreur.

## Commande de vérification

```bash
pnpm check && pnpm --filter @sonar/web build
```
