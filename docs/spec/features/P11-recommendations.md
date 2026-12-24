# P11. Recommandations ListenBrainz et MusicBrainz

Statut : livré par [S25-001](../../tickets/S25-001-recommandations-serveur.md) et [S25-002](../../tickets/S25-002-recommandations-web.md). La décision est dans [ADR-0032](../../adr/0032-recommandations-listenbrainz.md).

## Parcours

Dans **Découverte**, la carte **Recommandé pour toi** propose des morceaux **de ma bibliothèque**, classés par les écoutes de la communauté ListenBrainz et par les similarités calculées sur ces écoutes. Chaque ligne indique d'où vient la proposition : **Recommandé par ListenBrainz** pour le filtrage collaboratif du compte lié, **Proche de « … »** pour une similarité amorcée par un morceau que j'écoute. Je peux lire la sélection d'un clic, ou l'enregistrer en playlist avec le geste existant.

Sans compte ListenBrainz lié, aucune donnée d'écoute ne quitte le serveur : la carte explique qu'il manque un signal au lieu d'échouer. Les similarités partent de mes morceaux les plus écoutés, ce qui les transmet à ListenBrainz ; elles ne sont donc demandées que si j'y envoie déjà mes écoutes.

## Règles métier

- `GET /api/v1/recommendations?limit=` — session requise, `limit` entier de `1` à `50`, défaut `30`. La réponse est privée et non stockable, comme le mix hebdomadaire.
- Seules des **pistes possédées et présentes** sont renvoyées (`missing = 0`). Une recommandation qu'on ne peut pas jouer n'a pas sa place ici.
- Deux sources, dans cet ordre :
  1. **`collaborative_filtering`** — `GET {SONAR_LISTENBRAINZ_URL}/1/cf/recommendation/user/{compte}/recording?count=` sur le compte ListenBrainz lié. Le nom de compte vient de `/1/validate-token`, appelé au premier calcul puis conservé dans `user_settings.listenbrainz_username` : il n'est jamais deviné à partir du nom d'utilisateur Sonar. Le nom n'est écrit que si le token lu est toujours celui du compte. Un token refusé (`valid: false`) rend la source vide et n'est plus présenté à ListenBrainz tant que le compte ne le remplace pas (mémoire du processus). Un `204` de ListenBrainz (recommandations pas encore calculées) rend la source vide sans erreur.
  2. **`similar_recording`** — `GET {labs}/similar-recordings/json?recording_mbids=&algorithm=` de ListenBrainz Labs, pour au plus **3** amorces : les pistes possédées les plus écoutées du compte, classées par nombre d'écoutes décroissant puis identifiant croissant, qui portent un `tracks.mbid`, et seulement si le compte a lié ListenBrainz avec l'envoi des écoutes activé (`scrobble_listenbrainz = 1`). Une amorce absente de la bibliothèque n'est pas proposée. Le nom d'algorithme est figé côté serveur (voir [ADR-0032](../../adr/0032-recommandations-listenbrainz.md)).
- Correspondance avec la bibliothèque, dans cet ordre, par piste candidate :
  1. `tracks.mbid` égal à l'identifiant d'enregistrement.
  2. À défaut, **identité normalisée** : `lower(trim(titre))` et `lower(trim(nom d'artiste))` de la piste locale comparés au titre et à l'un des artistes de la candidate. La candidate porte déjà son titre et son artiste quand elle vient de Labs ; quand elle vient du filtrage collaboratif, qui ne rend que des identifiants, MusicBrainz la décrit (`/ws/2/recording/{mbid}?inc=artist-credits`). Les réponses, y compris « enregistrement inconnu », sont mises en cache 24 h en mémoire ; une candidate déjà en cache ne coûte rien. Chaque requête lance au plus **3** nouvelles résolutions, et aucune après 15 s, si bien que les requêtes suivantes décrivent les candidates suivantes au lieu de redemander les mêmes.
  3. Aucune correspondance : la candidate est écartée.
- Exclusions : piste manquante, piste notée 1 ou 2 par le compte ([S29](S29-notes-et-favoris.md), elle ne sert pas non plus d'amorce), piste déjà écoutée par le compte dans les **28 jours** précédents (toutes écoutes, y compris sous le seuil du scrobble), doublon — la première occurrence gagne.
- Ordre : toutes les candidates `collaborative_filtering` d'abord, dans l'ordre de score décroissant rendu par ListenBrainz ; puis les candidates `similar_recording`, par amorce (écoutes décroissantes) puis score décroissant. À score égal, départage par identifiant d'enregistrement, avant la correspondance locale. Aucun score n'est exposé : il n'est pas comparable d'une source à l'autre, donc l'ordre porte l'information.
- États : `ready` avec au moins une piste ; sinon `empty` avec un motif — `no_signal` (aucune source interrogeable ou aucune candidate), `no_local_match` (des candidates, aucune correspondance locale), `disabled` (`SONAR_RECOMMENDATIONS_OFFLINE=1`).
- Le filtrage collaboratif et les similarités sont interrogés en parallèle, les amorces Labs aussi.
- Une source externe en panne (`5xx`, délai dépassé, réponse indécodable) est **sautée** et n'est pas listée dans `sources`. La route ne répond `503 provider_unavailable` que si toutes les sources sollicitées ont échoué.
- Les écoutes déposées à ListenBrainz portent les identifiants connus (`recording_mbid`, `release_mbid`, `artist_mbids`) et un `User-Agent` `Sonar/<version> ( <contact> )`. Sans identifiants, la recommandation du compte reste fondée sur le texte des métadonnées.

## États et erreurs

- `401` sans session.
- `422 invalid_limit` si `limit` n'est pas un entier de `1` à `50`.
- `503 provider_unavailable` si toutes les sources sollicitées échouent.
- `empty` n'est pas une erreur : c'est un état rendu `200`.

## Limites connues

- Le scanner lit l'identifiant d'enregistrement MusicBrainz écrit par Picard ou beets (`MUSICBRAINZ_TRACKID`, `UFID`) dans `tracks.mbid`. L'index unique `tracks_mbid` n'admet qu'un porteur : quand le même enregistrement figure sur plusieurs fichiers (album et compilation), le premier indexé le garde et les suivants passent par l'identité normalisée. `albums.mbid` et `artists.mbid` ne sont pas encore remplis. Une bibliothèque sans tags MusicBrainz n'a aucune amorce de similarité.
- La normalisation est `lower(trim(...))` des deux côtés : pas de repli des accents, pas d'écrasement des espaces internes, donc « Björk » et « Bjork » ne se rencontrent pas.
- La similarité reste dépendante de la couverture de ListenBrainz : un artiste confidentiel n'a pas de voisins calculés.
- Aucune écriture : les identités résolues vivent en mémoire du processus et disparaissent au redémarrage.

## Hors périmètre

Acquisition d'une piste recommandée mais non possédée ; import des playlists « Weekly Jams » et « Weekly Exploration » ; retour de feedback à ListenBrainz ; cache persistant ou job planifié ; remplacement du mix hebdomadaire ; lecture automatique déclenchée par les recommandations.

## Vérification

- [Test HTTP Effect](../../../apps/server-effect/src/http/recommendations.test.ts) contre de faux serveurs ListenBrainz, Labs et MusicBrainz : ordre des sources, correspondance par identifiant puis par identité, exclusions, plafond, états vides, source en panne sautée, `503` quand tout échoue, isolation entre deux comptes, `422` sur `limit`.
- Conformité : `GET /api/v1/recommendations` sans session (`401`), forme de la réponse, en-têtes privés.
- Web : [test de la carte](../../../apps/web/src/effect-pages/recommendations.test.ts) pour les états prêt, vide et erreur, l'origine affichée et la lecture.
