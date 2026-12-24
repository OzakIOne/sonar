# S27. Fédération de serveurs

Statut : spécifié le 24 décembre 2026. Décision : [ADR-0034](../../adr/0034-federation-de-serveurs.md). Ticket : [S27-001](../../tickets/S27-001-federation.md).

## Parcours

Sur le PC, dans **Réglages → Serveurs reliés**, je crée un accès « MacBook » et je copie son jeton. Sur le MacBook, j'ajoute le serveur « PC » avec son adresse et ce jeton. Les musiques du PC apparaissent avec les miennes. J'éteins le PC : elles disparaissent des listes mais gardent leurs tags et leur place dans mes playlists. Je le rallume : elles reviennent seules.

## Accès donné par ce serveur

- Propriétaire seulement, mutations avec CSRF. Le jeton est montré une fois ; seule son empreinte est conservée. Révoquer agit à la requête suivante. La dernière utilisation est notée à la minute près.
- Les routes `GET /api/v1/federation/{catalog,stream,covers}` n'acceptent qu'un jeton `Authorization: Bearer`, jamais une session, et `401 invalid_federation_token` sinon. Ce jeton n'ouvre aucune autre route.
- Le catalogue ne liste que les pistes dont le fichier est ici : `missing = 0` et absentes de `federation_tracks`. Il est trié par `id` ; `cursor` est le dernier `id` lu, sinon `422 invalid_cursor`. `revision` change dès qu'un champ exporté, une piste ou une pochette change, et `limit=0` la renvoie seule. Elle ne change pas sans cela, même après un redémarrage.
- Une piste importée ou inconnue donne `404 track_not_found` sur le flux ; une pochette hors catalogue, `404`.

## Lecture d'un pair

- **Adresse** : `http` ou `https`, sans identifiants, requête ni fragment ; un chemin de base est permis, le `/` final est retiré. `http` n'est admis que pour une adresse IP privée, de bouclage, de lien local ou `100.64.0.0/10`, un nom sans point, ou un nom en `.local`, `.lan`, `.home.arpa` ou `.ts.net`. Sinon `422 invalid_peer_url`.
- **Ajout** : le pair est contacté d'abord. Pas de réponse valide : `422 peer_unreachable` ; jeton refusé : `422 peer_unauthorized` ; même `serverId` que ce serveur : `409 peer_is_self` ; pair déjà actif : `409 peer_exists`. Un pair retiré puis ajouté reprend la même ligne et ses pistes. L'import suit en tâche de fond.
- **Vérification** : toutes les 30 secondes, chaque pair est interrogé avec `limit=0`, les pairs en parallèle, 5 secondes au plus chacun. Révision différente ou pistes masquées : import. Deux échecs de suite : `offline`, pistes `missing`. Jeton refusé : `unauthorized` tout de suite, pistes `missing`. Un pair qui répond avec un autre `serverId` est traité comme injoignable.
- **Import** : toutes les pages sont lues et validées avant la première écriture, puis écrites par lots de 250 pistes pour ne pas bloquer les autres écritures. Une nouvelle piste reste masquée jusqu'à la dernière transaction, qui pose la révision et la disponibilité. Un échec de lecture ou une révision qui change en cours de lecture n'écrit rien ; un échec d'écriture ne pose pas la révision, et l'import suivant reprend avec les mêmes `id`. Un seul import à la fois par pair.
- **Écriture** : `path = sonar-peer://<peerId>/<remoteId>`, `source_path`, `isrc` et `mbid` à `NULL`. L'`id` local d'une piste distante ne change jamais. Artistes et albums passent par les fonctions de recherche ou création du scan. Une piste qui n'est plus listée devient `missing`, `listed = 0`. Une piste inchangée depuis le dernier import n'est pas réécrite. Un nom d'artiste ou d'album vide devient « Unknown Artist » ou « Unknown Album ».
- **Disponibilité** : une piste importée est visible si son pair est `online`, si elle est listée, et si aucune piste locale visible ni aucun pair en ligne ajouté plus tôt n'a la même empreinte. La règle est réévaluée après chaque vérification et après chaque scan local. Un album ou un artiste qui n'a que des pistes importées masquées disparaît aussi des listes, et les pistes importées masquées ne sont comptées dans aucune liste ni statistique de bibliothèque, API native et Subsonic. L'historique, le récap et le profil du mix gardent les écoutes passées ; les playlists manuelles et les épingles gardent la piste, pour qu'un client qui les réécrit ne la perde pas.
- **Pochettes** : copiées après l'import pour les albums qui n'en ont pas, 10 Mio au plus, image seulement, 20 secondes au plus par passage. Un échec n'annule pas l'import et sera retenté.
- **Audio** : `GET` et `HEAD /stream/{trackId}`, `/download/{trackId}` et Subsonic relaient le pair avec `Range`, `If-None-Match`, `format`, `maxBitrate` et `timeOffset` (un pair plus ancien ignore ce dernier et part du début), sans mettre le fichier en mémoire. Une réponse compressée est refusée et la politique de cache est celle de ce serveur. Pair injoignable : `503 peer_unavailable`, avec le même message en Subsonic. Couper le client coupe la requête vers le pair.
- **Travaux locaux** : le scan, l'analyse de volume et le compteur `missingTracks` ignorent les pistes importées.
- **Retrait** : le jeton est effacé, les pistes deviennent `missing`, rien n'est supprimé.

Les réponses du pair sont des données non fiables : taille bornée (16 Mio par page, 256 Mio au total, curseur de 64 caractères), schéma validé (un champ inconnu est ignoré), redirections et page vide suivie d'un curseur refusées, 200 000 pistes au plus. Ni le jeton ni l'adresse complète ne sont journalisés.

## Interface

La section **Serveurs reliés** des réglages, propriétaire seulement, montre les serveurs lus (nom, adresse, état, nombre de pistes, doublons masqués, dernière réponse) avec « Vérifier » et « Retirer », et les accès donnés avec « Révoquer ». Le jeton créé s'affiche une fois avec un bouton de copie et disparaît quand on le ferme. Retirer et révoquer demandent confirmation. Chaque code d'erreur a son message.

## Hors périmètre

Synchroniser tags, playlists, favoris ou écoutes ; relier trois serveurs en chaîne ; découvrir les serveurs automatiquement ; importer les vidéos ou les paroles ; lire hors ligne une piste d'un pair éteint.
