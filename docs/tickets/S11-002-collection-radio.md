# Ticket S11-002 — Radio depuis une collection

Statut : fait. Prouvé par [`collection-actions.test.ts`](../../apps/web/src/effect-pages/collection-actions.test.ts) et [`radio.test.ts`](../../apps/web/src/lib/radio.test.ts).

## Objectif

Ajouter **Lancer la radio** aux en-têtes d'album, d'artiste, de bibliothèque (donc filtre par tag) et au menu de playlist.

## Hors périmètre

- Radio depuis la page Tags.
- Nouvelle route serveur.

## Dépendances

- [Spec P7 §2](../spec/features/P7-quick-wins.md#2-radio-depuis-un-artiste-un-album-une-playlist-ou-un-filtre-de-bibliothèque-s11-002)

## Critères d'acceptation

1. `apps/web/src/lib/radio.ts` construit la file (3 graines max, 5 morceaux de collection max, tourniquet, sans doublon, plafond 40) ; tests unitaires déterministes avec un tirage injecté.
2. `CollectionActions` et le menu de `playlist-detail` exposent l'action, avec toasts FR/EN.
3. E2E : la radio d'un album remplit la file avec au moins un morceau hors de l'album.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/lib/radio.test.ts && pnpm exec playwright test apps/web/e2e/quick-wins.spec.ts -g radio
```
