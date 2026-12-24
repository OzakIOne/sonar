# P9. Suivre un artiste et voir ses nouvelles sorties

Statut : livré par [S21-002](../../tickets/S21-002-artist-follow-server.md) et [S21-004](../../tickets/S21-004-new-releases-web.md). La page artiste enrichie est décrite dans [P9-artist-page](P9-artist-page.md).

## Parcours

Sur la page d'un artiste, je clique **Suivre**. Le bouton garde son libellé **Suivre** et passe à l'état enfoncé (`aria-pressed="true"`), qu'un lecteur d'écran annonce ; un second clic arrête le suivi. Suivre ou ne plus suivre invalide aussi les requêtes de la page **Nouvelles sorties**. La page **Nouvelles sorties** (`/releases`, dans la navigation à côté de **Découverte**) liste les sorties récentes et à venir des artistes que je suis, telles que Lidarr les connaît. Une sortie déjà dans ma bibliothèque est marquée et mène à l'album ; une sortie absente propose **Demander**, qui crée la demande d'acquisition existante. Sans Lidarr, je peux toujours suivre des artistes et la page le dit au lieu d'échouer.

## Décisions

- **Suivi par compte** : table `artist_follows (user_id, artist_id, created_at)`, migration `12_artist_follows`, additive (`CREATE TABLE IF NOT EXISTS`) et donc sûre ; la retirer ne touche aucune autre donnée. Supprimer un compte ou un artiste supprime ses suivis (`ON DELETE CASCADE`).
- **Routes** : `PUT` et `DELETE /api/v1/artists/{artistId}/follow` (idempotentes, CSRF), `GET /api/v1/artist-follows` (liste paginée du compte), `GET /api/v1/artist-follows/releases` (sorties). Un artiste inconnu répond `404 artist_not_found`.
- **Lidarr suit l'artiste, sans rien télécharger.** Suivre, quand Lidarr est configuré et que le compte est le propriétaire, vérifie que l'artiste existe dans Lidarr ; sinon il l'ajoute avec `monitored: true`, `monitorNewItems: "none"` et `addOptions: { monitor: "unknown", albumsToMonitor: [], searchForMissingAlbums: false }`. `monitor: "none"` est exclu : Lidarr 3 en déduit `monitored: false` et l'artiste ne serait plus suivi. Lidarr rafraîchit alors la discographie de l'artiste, mais ne surveille ni ne cherche aucun album : « rien n'est téléchargé sans clic » reste vrai. Un artiste déjà présent n'est pas modifié. Arrêter de suivre ne retire rien de Lidarr, comme l'annulation d'une acquisition.
- **Propriétaire seulement pour Lidarr** : Lidarr est une ressource du serveur et l'acquisition est réservée au propriétaire ; le suivi d'un membre est enregistré mais ne modifie pas Lidarr (`lidarr: "owner_required"`).
- **Correspondance artiste** : l'identifiant MusicBrainz local (`artists.mbid`) quand il existe, comparé à `foreignArtistId` et cherché avec le terme `lidarr:<mbid>` ; sinon le nom comparé sans casse ni accents, cherché tel quel. La recherche d'ajout passe par `artist/lookup` de Lidarr.
- **Homonymes** : si plusieurs artistes Lidarr distincts portent le nom normalisé de l'artiste, que ce soit dans la bibliothèque Lidarr ou dans la réponse de `artist/lookup`, le serveur n'en ajoute ni n'en suit aucun et répond `lidarr: "ambiguous"`. Côté sorties, un artiste suivi ambigu est rendu avec `tracked: false` et aucune de ses sorties n'est listée. Le web affiche un message dédié.
- **MBID inactif pour l'instant** : le scanner ne remplit pas encore `artists.mbid` ni `albums.mbid`, donc la correspondance passe aujourd'hui par le nom et la détection « déjà possédé » par le titre. La comparaison par MBID s'activera dès que le scanner remplira ces colonnes. Attention : `foreignAlbumId` de Lidarr est un identifiant de *release group* MusicBrainz ; il ne correspondra à `albums.mbid` que si cette colonne reçoit aussi un identifiant de release group, pas de release.
- **Le suivi local ne dépend jamais de Lidarr.** `PUT /follow` enregistre d'abord le suivi, puis rend `200 ArtistFollow` avec l'état Lidarr : `tracked`, `not_configured`, `not_found` (aucun artiste Lidarr correspondant), `unavailable` (Lidarr injoignable, en erreur ou réponse indécodable), `owner_required` ou `ambiguous` (homonymes Lidarr, rien n'est ajouté).
- **Sorties** : `GET /api/v1/artist-follows/releases?pastDays=90&futureDays=90` (0 à 365 chacun) interroge `calendar` de Lidarr avec `unmonitored=true` et `includeArtist=true`, garde les albums des artistes suivis par le compte, et marque `upcoming` (date de sortie après aujourd'hui UTC). La réponse liste aussi chaque artiste suivi avec `tracked` pour expliquer une absence. Quand un même artiste Lidarr correspond à plusieurs artistes locaux suivis (par exemple deux graphies du même nom), chacune de ses sorties apparaît une fois par artiste local suivi. Tri : sorties à venir par date croissante, puis sorties passées par date décroissante, puis titre.
- **Déjà possédé** : une sortie est `owned` quand un album local a pour `mbid` l'identifiant Lidarr, ou porte le même titre (sans casse) et crédite l'artiste suivi ; `albumId` pointe cet album. Même règle que le doublon d'acquisition Lidarr.
- **Retour arrière** : `pnpm --filter @sonar/server-effect db:rollback` annule la dernière migration appliquée ; sur `12_artist_follows`, il supprime les deux index puis la table `artist_follows`, donc tous les suivis. Il refuse si `13_playlist_folders` est encore appliquée : annulez-la d'abord. Faites toujours une [sauvegarde](../../runbook.md#sauvegarde) juste avant, comme le décrit [le runbook](../../runbook.md#revenir-sur-une-migration).
- **Dégradation** : Lidarr non configuré ou injoignable → `503 provider_unavailable`, le code déjà utilisé par la découverte et l'acquisition. Le client montre alors la liste des artistes suivis (`GET /artist-follows`) et un message.
- **Client Lidarr unique** : les nouvelles fonctions (`calendar`, `artist/lookup`, ajout d'artiste sans album) vivent dans [lidarr.ts](../../../apps/server-effect/src/acquisition/lidarr.ts) et réutilisent son transport, ses schémas et la résolution des profils et du dossier racine.

## Erreurs et états

- `PUT`/`DELETE /follow` sans CSRF : `403 csrf_missing`. Sans session : `401`.
- `pastDays`/`futureDays` hors bornes ou non entiers : `422 invalid_limit`.
- **Demander** sur une sortie : `POST /acquisition/requests { provider: "lidarr", providerId }`, réservé au propriétaire ; un membre reçoit `403` et le web affiche « Seul le propriétaire du serveur peut demander une sortie. » au lieu de l'échec générique. Une sortie déjà possédée répond `duplicate` comme aujourd'hui.

## Hors périmètre

Notifications push ou e-mail de nouvelle sortie ; job planifié ; sorties sans Lidarr (MusicBrainz direct) ; retrait d'un artiste de Lidarr ; suivi depuis Subsonic (`star` reste distinct).

## Vérification

- [Test HTTP avec faux Lidarr](../../../apps/server-effect/src/http/artist-follow.test.ts) : suivi idempotent par compte, ajout Lidarr sans surveillance d'album, membre sans écriture Lidarr, Lidarr injoignable, sorties filtrées et marquées possédées, `503` sans configuration, terme `lidarr:<mbid>`, homonymes `ambiguous` sans ajout et sorties ignorées, une sortie par artiste local correspondant, réponse Lidarr indécodable `unavailable`, `pastDays`/`futureDays` non entiers ou hors bornes `422`.
- [Migration](../../../apps/server-effect/src/db/migrate.test.ts) : `12_artist_follows` appliquée sur une base neuve, puis annulée après `13_playlist_folders` et rejouée.
- Conformité : suivre, lister, ne plus suivre, et `503 provider_unavailable` sur les sorties du serveur de test sans Lidarr.
- Web : [test de la page](../../../apps/web/src/effect-pages/releases.test.ts) pour la liste, l'état sans Lidarr, la demande et le refus `403` d'un membre ; [test de la page artiste](../../../apps/web/src/effect-pages/artist-detail.test.ts) pour `aria-pressed` et le message `ambiguous`.
