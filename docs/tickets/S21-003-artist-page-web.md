# Ticket S21-003 — Afficher la page artiste enrichie

Statut : à faire.

## Objectif

Rendre l'agrégat de [S21-001](S21-001-artist-overview.md) dans `apps/web/src/effect-pages/artist-detail.ts`, sans requête hors du contrat.

## Critères d'acceptation

1. L'en-tête montre albums, morceaux, durée totale et écoutes du compte ; **Lire** et **Aléatoire** restent disponibles.
2. « Les plus écoutés » liste les morceaux de l'agrégat ; sans historique, la page montre les morceaux de l'artiste.
3. Les groupes Albums, Singles et EP, Compilations, Apparaît sur ne s'affichent que s'ils ont des albums.
4. Les artistes proches sont des liens vers leur page, avec la raison du rapprochement.
5. Tout texte visible passe par l'i18n (fr et en) ; la page garde des titres hiérarchisés pour l'accessibilité.

## Vérification

```sh
pnpm exec vitest --run apps/web/src/effect-pages/artist-detail.test.ts
pnpm check
```
