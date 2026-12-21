# Ticket S12-001 — Récapitulatif annuel partageable

Statut : fait. Prouvé par [`recap.test.ts`](../../apps/web/src/lib/recap.test.ts).

## Objectif

Route `/recap` qui calcule le bilan d'une année d'écoute et l'exporte en image PNG 9:16.

## Hors périmètre

- Route d'agrégat serveur (évolution de contrat).
- Pochettes dans l'image.
- Mix hebdomadaire (second volet de P6).

## Dépendances

- [Spec P6](../spec/features/P6-year-recap.md)
- [Prototype retenu : variante A « Story »](../prototypes/p6-recap-card.html)
- `GET /api/v1/scrobbles`, `GET /api/v1/tracks/{trackId}`

## Critères d'acceptation

1. `AppRoute.Recap` avec `?year=` en recherche, titre de page, lien **Mon année** depuis l'Historique.
2. Calcul (minutes, écoutes, morceaux, top 5 morceaux et artistes, genre, mois record) dans une fonction pure testée, égalités comprises.
3. Pagination des écoutes jusqu'à `total`, hydratation bornée à 6 requêtes, `404` toléré, `429` réessayé ; testé avec des lectures injectées et une `TestClock`.
4. États chargement, erreur avec réessai, vide.
5. Export PNG 1080 × 1920 `sonar-recap-AAAA.png` ; partage proposé seulement si `navigator.canShare({ files })`, repli sur le téléchargement si le partage est refusé. Le partage n'est pas vérifié sur Safari iOS.
6. E2E : après une écoute déclarée, `/recap` montre le morceau dans le top, le téléchargement produit un PNG 1080 × 1920 ; audit axe sans violation.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/lib/recap.test.ts apps/web/src/effect-pages/recap.test.ts && pnpm exec playwright test apps/web/e2e/recap.spec.ts
```
