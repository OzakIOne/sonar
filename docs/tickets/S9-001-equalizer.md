# Ticket S9-001 — Égaliseur graphique 10 bandes

Statut : fait. Prouvé par [`equalizer.test.ts`](../../apps/web/src/lib/equalizer.test.ts).

## Objectif

Ajouter un égaliseur 10 bandes (32 Hz à 16 kHz, ±12 dB) avec préréglages dans le lecteur Web Audio et son panneau dans **Réglages → Lecture**.

## Hors périmètre

- Synchronisation serveur des réglages d'égaliseur.
- Modification du contrat HTTP.

## Dépendances

- [ADR-0016](../adr/0016-web-audio-dsp-and-dual-deck.md)
- [Spec P3-equalizer](../spec/features/P3-equalizer.md)

## Critères d'acceptation

1. Module `apps/web/src/lib/equalizer.ts` définissant les 10 fréquences, les préréglages, la validation Schema et le clamping `[-12, +12]` dB.
2. Intégration dans `apps/web/src/lib/player.ts` : graphe Web Audio paresseux reliant `MediaElementAudioSourceNode` → filtres `BiquadFilterNode` → `GainNode` → `destination`, bypass à `0` dB quand désactivé, persistance `localStorage`.
3. Panneau `SettingsEqualizer` monté dans **Réglages → Lecture** (`apps/web/src/effect-pages/settings.ts`) avec interrupteur actif/inactif, sélecteur de préréglage, 10 curseurs accessibles (`aria-label`, `aria-valuetext`), bouton réinitialiser, libellés i18n FR/EN.
4. Tests unitaires (`equalizer.test.ts`, `player.test.ts`, `settings.test.ts`) et test E2E Chromium (`equalizer.spec.ts`) vérifiant persistance au rechargement et accessibilité.

## Commande de vérification

```bash
pnpm fmt:check && pnpm lint && pnpm lint:effect && pnpm typecheck && pnpm test apps/web/src/lib/equalizer.test.ts apps/web/src/lib/player.test.ts apps/web/src/effect-pages/settings.test.ts
```
