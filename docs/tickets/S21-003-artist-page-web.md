# Ticket S21-003 — Afficher la page artiste enrichie

Statut : fait. Révision jj `lqxnkpsz` ; prouvé par `artist-detail.test.ts` (en-tête, plus écoutés, groupes, artistes proches, introuvable, réessai).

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

## Preuve

`pnpm check` vert le 14 décembre 2026 (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test) et `pnpm conformance` : 57/57 checks passed, dont « artists: overview aggregates the local library » et « artists: follow, list, unfollow and releases without Lidarr ».

Correctifs de revue (`b0e6630e`) : bouton **Suivre** à libellé fixe avec `aria-pressed`, message traduit pour `ambiguous`, et suivre invalide aussi les requêtes de la page Nouvelles sorties. `artist-detail.test.ts` vérifie `aria-pressed` et le message. `pnpm check` vert après la revue indépendante (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test : 183 fichiers, 1281 tests) et `pnpm conformance` : 59/59 checks passed, le 14 décembre 2026.
