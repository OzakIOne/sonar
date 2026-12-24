# Spec — P2 : Radio et pistes similaires (tags et co-occurrence) (S10-002)

Statut : livré par [S10-002](../../tickets/S10-002-similar-radio.md).

## Objectif

Permettre de lancer une radio ou d'obtenir les pistes similaires à un morceau donné à partir des tags effectifs partagés et de la co-occurrence dans les playlists, sans recommandation opaque ni service externe.

## Règles métier

- Endpoint `GET /api/v1/tracks/{trackId}/similar?limit=20` (session requise, `limit` entier entre `1` et `50`, défaut `20`).
- Renvoie `404` si `trackId` est inconnu.
- Exclut la piste source, les pistes `missing = 1` et celles que le compte a notées 1 ou 2 ([S29](S29-notes-et-favoris.md)).
- Calcul de score déterministe par piste candidate :
  - `+3` par tag effectif partagé (tags portés directement par la piste, son album ou ses artistes).
  - `+2` par playlist partagée (`playlist_items`) dans les playlists accessibles à l'utilisateur.
  - `+1` par artiste partagé (`track_artists`).
- Seules les pistes avec `score > 0` sont renvoyées, triées par `score DESC`, puis nombre d'écoutes utilisateur décroissant, puis titre croissant.
- Côté client, l'action **Lancer la radio** dans le menu d'une piste appelle `GET /api/v1/tracks/{trackId}/similar`, remplit la file avec `[pisteSource, ...similaires]` et affiche une notification de confirmation (ou un message dédié si aucune piste similaire n'a encore de lien commun).

## Hors périmètre

- Embeddings audio ou services externes de recommandation.
- Génération infinie automatique en fin de file.

## Erreurs attendues

- `401` sans session.
- `404` si la piste source n'existe pas.
- `422` si `limit` est hors `[1, 50]`.
