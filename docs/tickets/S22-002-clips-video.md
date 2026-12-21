# Ticket S22-002 — Clips vidéo

Statut : fait. Prouvé par [`videos.test.ts`](../../apps/web/src/effect-pages/videos.test.ts) ; migration `14_videos`.

## Objectif

Ajouter l'import et la lecture de clips vidéo locaux dans Sonar (table, scanner, endpoints
OpenAPI, client API typé et page Sigil `/videos`).

## Dépendances

- [Spec S22-clips-video](../spec/features/S22-clips-video.md)
- [Contrat OpenAPI](../spec/contract/openapi.yaml)

## Critères d'acceptation

1. La migration `14_videos` crée `videos` sans toucher aux tables de pistes, et se rejoue ou se
   rollback proprement.
2. Le scanner vidéo importe `.mp4`, `.webm`, `.mkv`, `.mov` et `.m4v` depuis l'inbox vers
   `<library>/Videos`, déduplique par hash et marque les sources disparues `missing`.
3. `GET /api/v1/videos` et `GET|HEAD /api/v1/videos/{videoId}/stream` sont décrits dans
   `docs/spec/contract/openapi.yaml`, générés dans `@sonar/api-client`, et couverts par un test HTTP
   (session requise, liste, `Range`, `HEAD`, 404).
4. La page `/videos` liste les clips, permet d'en sélectionner un et rend un lecteur `<video>` avec
   les métadonnées de durée/résolution, plus un état vide.
5. `pnpm check` et `pnpm --filter @sonar/web build` passent.

## Commande de vérification

```bash
pnpm check && pnpm --filter @sonar/web build
```
