# S30-001. Bornes de lecture et forme d'onde côté serveur

Statut : à faire ; la route d'écriture des bornes passe une revue humaine (permission propriétaire). Règles : [S30](../spec/features/S30-decoupe-des-pistes.md).

## Objectif

Stocker deux bornes par piste et les appliquer à tout audio rendu par le serveur, selon S30 et l'ADR-0036.

## Lots

- **A. Contrat** : `PATCH /api/v1/tracks/{trackId}/trim`, `GET /api/v1/tracks/{trackId}/waveform`, champs `trim` et `sourceDurationMs` de `Track` ; fichier gelé et `@sonar/api-client` régénérés.
- **B. Données** : migration réversible `22_track_trim` (`trim_start_ms`, `trim_end_ms`), `schema.sql`, effacement au changement de `content_hash`.
- **C. Audio** : stream web et Subsonic coupés par ffmpeg via le cache de transcodage, etag avec bornes, durée coupée dans les réponses JSON et Subsonic.
- **D. Forme d'onde** : 1 000 pics par `content_hash`, calculés par ffmpeg, mis en cache.

## Critères d'acceptation

- Une piste coupée de 5 s au début dure 5 s de moins dans `GET /tracks/{id}`, dans `getSong` Subsonic et dans le fichier streamé.
- Rétablir la piste rend un stream identique octet pour octet à celui d'avant la coupe.
- Un membre de la famille reçoit `403` sur `PATCH /trim` et sur `/waveform`.
- Rollback de `22_track_trim` testé ; aucun fichier de la bibliothèque n'est écrit.

## Vérification

```sh
pnpm check
pnpm conformance
```
