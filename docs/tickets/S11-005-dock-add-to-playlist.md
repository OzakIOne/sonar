# Ticket S11-005 — Ajouter à une playlist depuis la barre de lecture

Statut : fait. Le bouton vit dans [`player-bar.ts`](../../apps/web/src/effect-pages/player-bar.ts), prouvé par [`player-bar.test.ts`](../../apps/web/src/effect-pages/player-bar.test.ts).

## Objectif

Bouton **Ajouter à une playlist** dans la barre de lecture, à côté du favori, réutilisant le dialogue du menu des morceaux.

## Hors périmètre

- Choix multiple de playlists en une fois.

## Dépendances

- [Spec P7 §5](../spec/features/P7-quick-wins.md#5-ajouter-à-une-playlist-depuis-la-barre-de-lecture-s11-005)

## Critères d'acceptation

1. Le dialogue de choix de playlist est extrait en composant réutilisable, consommé par `TrackList` et `PlayerBar`.
2. Ajout en épingle pour une playlist à règle, toast FR/EN.
3. Bouton présent seulement avec un morceau courant, nom accessible et `aria-expanded` ; le morceau ajouté est celui de l'ouverture du dialogue.
4. E2E : ajouter le morceau en cours à une playlist le fait apparaître dans cette playlist ; audit axe sans violation.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/effect-pages/player-bar.test.ts && pnpm exec playwright test apps/web/e2e/quick-wins.spec.ts -g playlist
```
