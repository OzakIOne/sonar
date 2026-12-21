# Spec S21 — Migration du client web vers `sigil`

Statut : livré par [S21-005](../../tickets/S21-005-sigil-migration.md), sauf le critère 2 : `apps/web/src/styles/*.css` reste à porter dans le preset `@sigil/style`.

Références : [ADR-0029](../../adr/0029-client-sigil.md), [S2-client](./S2-client.md), [P10-machines-etat](./P10-machines-etat.md).

## Objectif

Remplacer `effect/ui`, `@effect/ui-devtools`, `@typeonce/effect-machine` (côté web) et les feuilles CSS manuelles (`apps/web/src/styles/*.css`) par `neolectron/sigil` (`sigil`, `@sigil/kit`, `@sigil/style`, `@sigil/vite`, `@sigil/devtools`) tout en conservant 100 % des fonctionnalités, routes, raccourcis, thèmes, comportements hors ligne/PWA et du contrat OpenAPI.

## Périmètre

### Inclus

- Installation de `sigil`, `@sigil/kit`, `@sigil/style`, `@sigil/vite`, `@sigil/devtools` (SHA `1570db03bc062b9e942a3a55be0c0e3abcaa0a90`), `@effect/platform-browser@4.2.0` et `happy-dom` (devDependency pour les tests `sigil/test`).
- Configuration Vite (`apps/web/vite.config.ts`) avec `sigil({ style: css })` en mode SPA (sortie `.output/public`, service worker préservé, proxy dev `/sonar-api/`, `/share/`, `/health`, `/version` préservé).
- Design system typé (`apps/web/src/design.ts`) couvrant les tokens sémantiques, les 7 thèmes (`[data-theme=...]`), les media queries (`pointer: coarse`, `max-width: 760px`, `forced-colors: active`), les animations et les globals.
- Migration des 3 machines client (`connectivity-machine.ts`, `handoff-machine.ts`, `player-lifecycle-machine.ts`) et de `machine-runtime.ts` vers `sigil/machine`.
- Migration du routeur (`app-route.ts` → arbre `Route.root` / `Route.make` / `Route.page` / `Route.lazy`) pour l'ensemble des 27 routes existantes, avec `useTitle` réactif sur le titre du morceau en cours.
- Migration du shell (`app.ts`), des composants transverses (`player-bar`, `command-palette`, `context-menu`, `toast-region`, `navigation-guard`, `server-switcher`, `plugin-slots`, `confirm-dialog`, `playlist-picker`, `tag-editor`, `track-list`, `cover-art`, `favorite-button`, `download-button`, `share-button`, `handoff-panel`, `lyrics-panel`, `rule-editor`) et de toutes les pages (`home`, `library`, `albums`, `album-detail`, `artists`, `artist-detail`, `tags`, `playlists`, `playlist-detail`, `discover`, `releases`, `query`, `queue`, `history`, `rooms`, `room-detail`, `room-invitation`, `blends`, `blend-detail`, `recap`, `offline`, `imports`, `plugins`, `plugin-detail`, `settings` + panneaux, `login`).
- Migration des tests unitaires et d'intégration web vers `sigil/test` (`Scene`), mise à jour des conventions (`scripts/code-conventions.test.ts` et `AGENTS.md`).
- Suppression de `apps/web/src/styles/*.css`, `@effect/ui-devtools` et `@typeonce/effect-machine` dans `apps/web`.

### Hors périmètre

- SSR (`sigil/server`) et Server Functions (`sigil/fn`).
- Modification du backend `apps/server-effect` ou du contrat OpenAPI.
- Modification du langage de règles ou du catalogue `@sonar/i18n`.

## Invariants vérifiables

1. Aucune importation de `effect/ui`, `@effect/ui-devtools` ou `@typeonce/effect-machine` ne subsiste dans `apps/web`.
2. Aucun fichier `.css` manuel ne subsiste dans `apps/web/src/styles/`.
3. Toutes les URLs publiques listées dans `app-route.ts` restent résolues et navigables sans rupture.
4. `pnpm check` (ast-grep, oxfmt, check-contract, lint+typecheck 4 couches, vitest) et `pnpm --filter @sonar/web build` passent à zéro erreur.
