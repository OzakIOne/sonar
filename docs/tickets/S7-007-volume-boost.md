# S7-007. Volume au-delà de 100 % via un gain node

Statut : fait. Prouvé par [`loudness.test.ts`](../../apps/web/src/lib/loudness.test.ts).

Voir la [spec P1](../spec/features/P1-volume-boost.md) et l'[issue #1](https://github.com/OzakIOne/sonar/issues/1).

## Objectif et dépendances

Permettre d'activer un plafond de volume à 200 % depuis **Réglages → Lecture** et appliquer le gain au-delà de 100 % via Web Audio (`GainNode`). Dépend uniquement du lecteur web, de la barre de lecture et de la section Lecture des réglages. Le contrat HTTP reste inchangé.

## Critères d'acceptation

- Désactivé par défaut (plafond 100 %). Le curseur et les raccourcis ne dépassent pas 100 % tant que l'option est inactive.
- Activer l'option dans **Réglages → Lecture** étend le curseur et les raccourcis jusqu'à 200 % et persiste après rechargement.
- Un volume supérieur à 100 % crée un `GainNode` connecté à l'élément audio, laisse `audio.volume` à `1` et applique le gain demandé (ou `0` en sourdine), sans lever d'erreur `IndexSizeError`.
- Revenir sous 100 % après activation du `GainNode` n'applique pas de double atténuation.
- Désactiver l'option ramène immédiatement tout volume supérieur à 100 % à 100 %, met à jour le gain et persiste après rechargement.

## Vérification

```sh
pnpm check
pnpm test apps/web/src/lib/player.test.ts apps/web/src/effect-pages/player-bar.test.ts
pnpm e2e apps/web/e2e/volume-boost.spec.ts apps/web/e2e/player.spec.ts
```
