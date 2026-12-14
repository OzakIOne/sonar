# P9. Suivre un artiste et voir ses nouvelles sorties

Statut : livré par [S21-002](../../tickets/S21-002-artist-follow-server.md) et [S21-004](../../tickets/S21-004-new-releases-web.md). La page artiste enrichie est décrite dans [P9-artist-page](P9-artist-page.md).

## Parcours

Sur la page d'un artiste, je clique **Suivre**. Le bouton devient **Suivi** ; un second clic arrête le suivi. La page **Nouvelles sorties** (`/releases`, dans la navigation à côté de **Découverte**) liste les sorties récentes et à venir des artistes que je suis, telles que Lidarr les connaît. Une sortie déjà dans ma bibliothèque est marquée et mène à l'album ; une sortie absente propose **Demander**, qui crée la demande d'acquisition existante. Sans Lidarr, je peux toujours suivre des artistes et la page le dit au lieu d'échouer.

## Décisions

- **Suivi par compte** : table `artist_follows (user_id, artist_id, created_at)`, migration `12_artist_follows`, additive (`CREATE TABLE IF NOT EXISTS`) et donc sûre ; la retirer ne touche aucune autre donnée. Supprimer un compte ou un artiste supprime ses suivis (`ON DELETE CASCADE`).
- **Routes** : `PUT` et `DELETE /api/v1/artists/{artistId}/follow` (idempotentes, CSRF), `GET /api/v1/artist-follows` (liste paginée du compte), `GET /api/v1/artist-follows/releases` (sorties). Un artiste inconnu répond `404 artist_not_found`.
- **Lidarr suit l'artiste, sans rien télécharger.** Suivre, quand Lidarr est configuré et que le compte est le propriétaire, vérifie que l'artiste existe dans Lidarr ; sinon il l'ajoute avec `monitored: true`, `monitorNewItems: "none"` et `addOptions.monitor: "none"`, `searchForMissingAlbums: false`. Lidarr rafraîchit alors la discographie de l'artiste, mais ne surveille ni ne cherche aucun album : « rien n'est téléchargé sans clic » reste vrai. Un artiste déjà présent n'est pas modifié. Arrêter de suivre ne retire rien de Lidarr, comme l'annulation d'une acquisition.
- **Propriétaire seulement pour Lidarr** : Lidarr est une ressource du serveur et l'acquisition est réservée au propriétaire ; le suivi d'un membre est enregistré mais ne modifie pas Lidarr (`lidarr: "owner_required"`).
- **Correspondance artiste** : l'identifiant MusicBrainz local (`artists.mbid`) quand il existe, sinon le nom comparé sans casse ni accents. La recherche d'ajout passe par `artist/lookup` de Lidarr.
- **Le suivi local ne dépend jamais de Lidarr.** `PUT /follow` enregistre d'abord le suivi, puis rend `200 ArtistFollow` avec l'état Lidarr : `tracked`, `not_configured`, `not_found` (aucun artiste Lidarr correspondant), `unavailable` (Lidarr injoignable ou en erreur) ou `owner_required`.
- **Sorties** : `GET /api/v1/artist-follows/releases?pastDays=90&futureDays=90` (0 à 365 chacun) interroge `calendar` de Lidarr avec `unmonitored=true` et `includeArtist=true`, garde les albums des artistes suivis par le compte, et marque `upcoming` (date de sortie après aujourd'hui UTC). La réponse liste aussi chaque artiste suivi avec `tracked` pour expliquer une absence. Tri : sorties à venir par date croissante, puis sorties passées par date décroissante, puis titre.
- **Déjà possédé** : une sortie est `owned` quand un album local a pour `mbid` l'identifiant Lidarr, ou porte le même titre (sans casse) et crédite l'artiste suivi ; `albumId` pointe cet album. Même règle que le doublon d'acquisition Lidarr.
- **Dégradation** : Lidarr non configuré ou injoignable → `503 provider_unavailable`, le code déjà utilisé par la découverte et l'acquisition. Le client montre alors la liste des artistes suivis (`GET /artist-follows`) et un message.
- **Client Lidarr unique** : les nouvelles fonctions (`calendar`, `artist/lookup`, ajout d'artiste sans album) vivent dans [lidarr.ts](../../../apps/server-effect/src/acquisition/lidarr.ts) et réutilisent son transport, ses schémas et la résolution des profils et du dossier racine.

## Erreurs et états

- `PUT`/`DELETE /follow` sans CSRF : `403 csrf_missing`. Sans session : `401`.
- `pastDays`/`futureDays` hors bornes ou non entiers : `422 invalid_limit`.
- **Demander** sur une sortie : `POST /acquisition/requests { provider: "lidarr", providerId }`, réservé au propriétaire ; un membre reçoit `403` et un message. Une sortie déjà possédée répond `duplicate` comme aujourd'hui.

## Hors périmètre

Notifications push ou e-mail de nouvelle sortie ; job planifié ; sorties sans Lidarr (MusicBrainz direct) ; retrait d'un artiste de Lidarr ; suivi depuis Subsonic (`star` reste distinct).

## Vérification

- [Test HTTP avec faux Lidarr](../../../apps/server-effect/src/http/artist-follow.test.ts) : suivi idempotent par compte, ajout Lidarr sans surveillance d'album, membre sans écriture Lidarr, Lidarr injoignable, sorties filtrées et marquées possédées, `503` sans configuration.
- [Migration](../../../apps/server-effect/src/db/migrate.test.ts) : `12_artist_follows` appliquée sur une base neuve.
- Conformité : suivre, lister, ne plus suivre, et `503 provider_unavailable` sur les sorties du serveur de test sans Lidarr.
- Web : [test de la page](../../../apps/web/src/effect-pages/releases.test.ts) pour la liste, l'état sans Lidarr et la demande.
