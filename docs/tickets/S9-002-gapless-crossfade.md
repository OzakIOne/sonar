# Ticket S9-002 — Enchaînement sans coupure (gapless) et fondu enchaîné (crossfade)

Statut : fait. Prouvé par [`deck-transition.test.ts`](../../apps/web/src/lib/deck-transition.test.ts).

## Objectif

Implémenter la double platine `<audio>` dans `apps/web/src/lib/player.ts` pour l'enchaînement sans coupure et le crossfade réglable (0 à 12 s), avec panneau dans **Réglages → Lecture**.

## Hors périmètre

- Normalisation EBU R128 (traitée dans S9-003).
- Modification du contrat HTTP.

## Dépendances

- [ADR-0016](../adr/0016-web-audio-dsp-and-dual-deck.md)
- [Spec P3-gapless-crossfade](../spec/features/P3-gapless-crossfade.md)

## Critères d'acceptation

1. Double platine (`activeDeck` / `standbyDeck`) dans `apps/web/src/lib/player.ts` avec préchargement de la piste suivante, bascule gapless synchrone sur fin de piste, et crossfade mesuré (`GainNode` Web Audio `linearRampToValueAtTime`, plus annulation sur action manuelle).
2. État `gapless` (défaut `true`) et `crossfadeSeconds` (défaut `0`, borné `0..12`) persistés dans `localStorage` et exposés sur `player`.
3. Panneau `SettingsTransitions` monté dans **Réglages → Lecture** (`apps/web/src/effect-pages/settings.ts`) avec libellés i18n FR/EN.
4. Tests unitaires (`player.test.ts`) couvrant préchargement, bascule gapless sans second `load`, rampe crossfade mesurée, annulation sur `next`/`seekTo`/`stop`, et persistance ; test E2E Chromium (`transitions.spec.ts`).

## Commande de vérification

```bash
pnpm fmt:check && pnpm lint && pnpm lint:effect && pnpm typecheck && pnpm test apps/web/src/lib/player.test.ts apps/web/src/effect-pages/settings.test.ts
```
