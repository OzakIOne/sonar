# Ticket S11-001 — Lecture automatique en fin de file

Statut : fait. Prouvé par [`autoplay.test.ts`](../../apps/web/src/lib/autoplay.test.ts).

## Objectif

Quand le morceau courant est le dernier de la file, ajouter au plus 10 morceaux similaires en fin de file, pour que l'écoute continue. Réglage **Lecture automatique** activé par défaut.

## Hors périmètre

- Marquage visuel des morceaux ajoutés.
- Toute modification du contrat HTTP.

## Dépendances

- [Spec P7 §1](../spec/features/P7-quick-wins.md#1-lecture-automatique-en-fin-de-file-s11-001)
- `GET /api/v1/tracks/{trackId}/similar` (S10-002)

## Critères d'acceptation

1. `apps/web/src/lib/autoplay.ts` expose des fonctions pures : décision de déclenchement et sélection des candidats (sans doublon, plafond 10), couvertes par `autoplay.test.ts`.
2. `player.ts` porte `autoplay` dans l'état, persisté sous `sonar.player.autoplay`, avec `setAutoplay` et un flux de changements.
3. Déclenchement au début du dernier morceau en lecture, répétition `off`, hors minuteur « fin de piste » et hors lecture hors-ligne ; une seule demande en vol, au plus 4 graines.
4. Réglage visible et recherchable dans **Réglages → Lecture**, textes FR/EN.
5. E2E : une file d'un morceau se prolonge avec des morceaux similaires.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/lib/autoplay.test.ts apps/web/src/effect-pages/settings-panels.test.ts && pnpm exec playwright test apps/web/e2e/quick-wins.spec.ts -g autoplay
```
