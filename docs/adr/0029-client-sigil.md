# ADR-0029 — Client Sigil (`neolectron/sigil`)

Statut : accepté (2026-12-16). Remplace l'[ADR-0013](./0013-effect-ui.md) et amende l'[ADR-0019](./0019-machines-etat-effect-machine.md) pour le client web (`apps/server-effect` conserve `@typeonce/effect-machine`).

## Contexte

`apps/web` repose sur `effect/ui` (modèle Elm + renderer VDOM + `@effect/ui-devtools`), `@typeonce/effect-machine` pour les machines client (`handoff`, `connectivity`, `player-lifecycle`), et ~6 000 lignes de CSS manuel (`apps/web/src/styles/*.css`). L'architecture porte deux runtimes d'état côté client (modèle Effect UI + machines externes), une couche `effect/ui` qui reste expérimentale et des styles non typés.

[`neolectron/sigil`](https://github.com/neolectron/sigil) unifie le frontend Effect dans un seul runtime : signaux fins sans VDOM (`sigil/signal`, `sigil/dom`), machines d'état Schema-first intégrées (`sigil/machine`), routeur typé par layout (`sigil/router`), requêtes réactives (`sigil/query`), primitives headless (`@sigil/kit`), design system atomique compilé au build (`@sigil/style` sur `yumcss`), plugin Vite (`@sigil/vite`) et devtools temps-réel (`@sigil/devtools`).

## Décision

1. **Migrer `apps/web` en SPA client-only vers `sigil`.** Aucune activation de `sigil/server` (SSR) : le client reste compilé en artefacts statiques par Vite dans `.output/public` avec service worker PWA, et parle au backend uniquement via `@sonar/api-client` (contrat OpenAPI inchangé).
2. **Dépendances épinglées sur SHA git.** `sigil`, `@sigil/kit`, `@sigil/style`, `@sigil/vite` et `@sigil/devtools` ne sont pas publiés sur npm (`private: true`). Ils sont installés via pnpm sur le commit SHA exact `756f666de0c501d12f3df645979938a969c368f8` (`github:neolectron/sigil#756f666de0c501d12f3df645979938a969c368f8&path:packages/...`), avec `effect@4.2.0` partagé et `@effect/platform-browser@4.2.0` pour `BrowserRuntime.runMain`. `yumcss@0.2.1` (dépendance de `@sigil/style`) est ajouté à `minimumReleaseAgeExclude` dans `pnpm-workspace.yaml`.
3. **Tout-sigil pour les vues, les machines et le style.**
   - **Vues** : builder typé `h` (`sigil/dom`) en `.ts` (sans JSX), composants `component`, `Show`, `For`, `Match` (`sigil/render`), tests de parcours via `Scene` (`sigil/test`) + `happy-dom`.
   - **Machines** : les trois machines client (`connectivity-machine`, `handoff-machine`, `player-lifecycle-machine`) migrent vers `sigil/machine` (`Machine.make`, `State`, `Event`, `Actor.make`). `@typeonce/effect-machine` est retiré de `apps/web` (conservé dans `apps/server-effect`).
   - **Primitifs UI** : `@sigil/kit` (`Dialog`, `Tabs`) remplace `effect/ui/kit` (`Drawer`, `Dialog`, `Tabs`, `Toaster`).
   - **Design system** : `@sigil/style` (`apps/web/src/design.ts`, compilé par `sigil({ style: css })` dans `vite.config.ts`) remplace intégralement `apps/web/src/styles/*.css` en préservant les 7 thèmes (`sonar-dark` par défaut, `sonar-light`, `oled`, `catppuccin-mocha`, `nord`, `rose-pine`, `warm-amber`) et les contraintes d'accessibilité.
4. **Suppression complète du legacy.** `effect/ui`, `@effect/ui-devtools`, `@typeonce/effect-machine` (côté `apps/web`) et `apps/web/src/styles/*.css` sont supprimés à l'issue de la migration.

## Conséquences

- Un seul runtime d'état et d'effets dans `apps/web`, typé de bout en bout (services `R`, erreurs `E`, tokens de style).
- Les tests DOM passent sur `sigil/test` (`Scene` + `happy-dom`), avec des assertions de rôles/accessibilité proches des tests navigateur.
- Les mises à jour de `sigil` se font en mettant à jour explicitement le commit SHA épinglé dans `package.json` / `apps/web/package.json`.
- Aucun impact sur `docs/spec/contract/openapi.yaml`, `packages/contract/db/schema.sql` ni `apps/server-effect`.
