# Ticket S9-003 — Normalisation EBU R128 au scan et côté lecteur

Statut : fait. Prouvé par [`loudness.test.ts`](../../apps/web/src/lib/loudness.test.ts).

## Objectif

Mesurer `loudness_lufs` et `loudness_peak_db` (EBU R128 via `ffmpeg`) au scan, les stocker en base via migration `4_track_loudness`, les exposer sur `Track` dans `openapi.yaml` / `@sonar/api-client`, et appliquer la normalisation `-14 LUFS` dans le lecteur web avec réglage dédié.

## Hors périmètre

- Normalisation par album.
- Modification des fichiers audio sources.

## Dépendances

- [ADR-0016](../adr/0016-web-audio-dsp-and-dual-deck.md)
- [Spec P3-loudness-normalization](../spec/features/P3-loudness-normalization.md)

## Critères d'acceptation

1. `docs/spec/contract/openapi.yaml` expose `loudnessLufs` et `loudnessPeakDb` (optionnels, nullables) sur `Track`, `packages/contract/db/schema.sql` ajoute `loudness_lufs` et `loudness_peak_db`, `@sonar/api-client` est régénéré et `ruby scripts/check-contract.rb` passe.
2. Migration `4_track_loudness` idempotente (vérifiée sur base existante et base neuve dans `migrate.test.ts`).
3. `apps/server-effect/src/library/loudness.ts` mesure via `ffmpeg` (`ebur128=peak=true`) et parse `I` et `Peak` ; `scan.ts` persiste les valeurs et `read.ts` les retourne sur `Track`.
4. `apps/web/src/lib/loudness.ts` calcule le gain vers `-14 LUFS` avec limite de pic anti-écrêtage ; `player.ts` l'applique sur `deckGain` et `SettingsNormalization` l'expose dans **Réglages → Lecture** avec persistance.
5. Tests unitaires serveur (`loudness.test.ts`, `migrate.test.ts`, `scan.test.ts`), client (`loudness.test.ts`, `player.test.ts`), E2E (`normalization.spec.ts`) et suite de conformité `pnpm conformance` verts.

## Commande de vérification

```bash
pnpm check && pnpm conformance
```
