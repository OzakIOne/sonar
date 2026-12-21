# S22 — Clips vidéo

Statut : livré par [S22-002](../../tickets/S22-002-clips-video.md).

Références : [01-domain](../01-domain.md), [contrat OpenAPI](../contract/openapi.yaml).

## Objectif

Permettre d'importer et de lire des clips vidéo locaux dans Sonar sans mélanger vidéos et pistes
audio : les clips ont leur propre table, leur propre page et leurs propres endpoints.

## Périmètre

### Inclus

- Table `videos` et migration `14_videos` : titre, durée, largeur, hauteur, format, taille, chemin
  géré, source inbox, hash de contenu et drapeau `missing`.
- Formats acceptés : `mp4`, `webm`, `mkv`, `mov`, `m4v`.
- Scan des fichiers vidéo dans l'inbox vers `<library>/Videos`, avec déduplication par hash,
  mise à jour des sources changées et masquage des fichiers disparus ; intégré au job `scan` et à
  la commande `library:scan`.
- Endpoints authentifiés `GET /api/v1/videos` (pagination, recherche `q`) et
  `GET|HEAD /api/v1/videos/{videoId}/stream` avec `Range`, `ETag` et types MIME vidéo.
- Page Sigil `/videos` : liste des clips, sélection, lecteur `<video controls>` et états vide/erreur.
- Entrée de navigation « Clips » dans la barre latérale et la feuille mobile.

### Hors périmètre

- Transcodage vidéo, HLS/DASH, sous-titres, pistes audio multiples et casting.
- Association automatique d'un clip à une piste ou à un album.
- Lecture vidéo hors-ligne/PWA et Subsonic vidéo.

## Invariants vérifiables

1. Un fichier vidéo déposé dans l'inbox est ajouté par `scanLibrary` sous `<library>/Videos` et
   listé par `GET /api/v1/videos`.
2. Un fichier vidéo supprimé passe `missing = 1` et disparaît de la liste.
3. `GET /api/v1/videos/{videoId}/stream` répond avec le bon `Content-Type`, supporte `Range`
   (206) et `HEAD`, et exige une session.
4. Les pistes audio, leurs compteurs `libraryTracks` et les jobs loudness restent inchangés.
5. `pnpm check` et `pnpm --filter @sonar/web build` passent.
