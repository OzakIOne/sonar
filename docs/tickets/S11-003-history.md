# Ticket S11-003 — Page Historique

Statut : fait. Prouvé par [`history.test.ts`](../../apps/web/src/lib/history.test.ts).

## Objectif

Route `/history` listant les écoutes du compte, groupées par jour, avec chargement progressif.

## Hors périmètre

- Effacement de l'historique.
- Piste embarquée dans `Play` (évolution de contrat).

## Dépendances

- [Spec P7 §3](../spec/features/P7-quick-wins.md#3-historique-découte-s11-003)
- `GET /api/v1/scrobbles`, `GET /api/v1/tracks/{trackId}`

## Critères d'acceptation

1. `AppRoute.History`, entrée de navigation **Historique**, titre de page et palette.
2. Regroupement par jour local et dédoublonnage par jour dans une fonction pure testée.
3. Pagination via `Query.InfiniteService` et `$.loadMore`, hydratation bornée à 6 requêtes simultanées.
4. États chargement, erreur avec réessai, vide.
5. E2E : après une écoute déclarée, la page affiche le morceau sous « Aujourd'hui » ; audit axe sans violation.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/effect-pages/history.test.ts && pnpm exec playwright test apps/web/e2e/quick-wins.spec.ts -g history
```
