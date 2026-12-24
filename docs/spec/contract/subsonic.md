# Contrat — surface Subsonic `/rest`

Surface de compatibilité pour les clients Subsonic et OpenSubsonic. Décision : [ADR-0018](../../adr/0018-subsonic-api.md). Elle n'appartient pas à `openapi.yaml` ; seules les routes de gestion du mot de passe Subsonic (`/api/v1/settings/subsonic`) y figurent.

## Transport

- Chemin : `/rest/<méthode>` ou `/rest/<méthode>.view`.
- Méthodes HTTP : `GET` (paramètres d'URL) et `POST` `application/x-www-form-urlencoded` (paramètres d'URL et du corps cumulés).
- Paramètres communs : `u`, `p`, `t`, `s`, `apiKey`, `v` (lu, non vérifié), `c` (lu, non vérifié), `f`.
- Format : XML par défaut, JSON avec `f=json`. `f=jsonp` → erreur 0 au format JSON.
- Un paramètre répété (`id`, `songId`, `songIdToAdd`, `songIndexToRemove`, `time`) est lu dans l'ordre.

## Enveloppe

JSON :

```json
{
  "subsonic-response": {
    "status": "ok",
    "version": "1.16.1",
    "type": "sonar",
    "serverVersion": "1.0.0",
    "openSubsonic": true
  }
}
```

XML :

```xml
<?xml version="1.0" encoding="UTF-8"?>
<subsonic-response xmlns="http://subsonic.org/restapi" status="ok" version="1.16.1" type="sonar" serverVersion="1.0.0" openSubsonic="true"/>
```

Le corps d'une méthode est un enfant de l'enveloppe (`artists`, `album`, `song`…). En XML, un scalaire devient un attribut, un objet un élément, un tableau des éléments répétés, et le champ `value` le texte de l'élément (`genre`, `line`). En JSON, la même structure est rendue telle quelle.

Erreur (HTTP 200) :

```json
{ "subsonic-response": { "status": "failed", "version": "1.16.1", "type": "sonar", "serverVersion": "1.0.0", "openSubsonic": true, "error": { "code": 40, "message": "Wrong username or password" } } }
```

## Codes d'erreur

| Code | Cas |
| --- | --- |
| 0 | Méthode inconnue ou non prise en charge (inventaire), `jsonp`, format de paramètre invalide, adresse de radio refusée, échéance de partage invalide |
| 10 | Paramètre requis manquant (identifiants compris, `byYear` sans `fromYear` et `toYear`), `currentIndex` hors de la file |
| 40 | Identifiants refusés, ou trop d'échecs (message `Too many failed attempts`) |
| 43 | `apiKey` avec `u`, `t` ou `p`, ou `p` avec `t` |
| 44 | `apiKey` inconnu ou révoqué |
| 50 | Écriture d'une playlist `auto`, remplacement d'une playlist non `manual` par `createPlaylist`, lecture d'un autre compte par un membre, méthode réservée au propriétaire, compte propriétaire visé par une gestion de compte, `jukeboxControl` |
| 70 | Piste, album, artiste, playlist, genre, pochette, partage, radio, signet, compte, vidéo, avatar ou épisode inconnus |

## Authentification

| Paramètres | Secret vérifié |
| --- | --- |
| `apiKey` | Mot de passe Subsonic du compte |
| `u` + `t` + `s` | Mot de passe Subsonic du compte : `t = md5(motDePasse + s)` en hexadécimal |
| `u` + `p` | Mot de passe Subsonic, sinon mot de passe de connexion ; `p` en clair ou `enc:` + hexadécimal UTF-8 |

`getOpenSubsonicExtensions` ne demande pas d'authentification. Toute autre méthode, inventoriée ou non, exige d'abord une authentification valide. Un `s` vide compte comme absent (10).

## Inventaire des méthodes

Toutes les méthodes de Subsonic 1.16.1 et d'OpenSubsonic figurent ici, avec un statut :

- **implémentée** : sémantique réelle sur les données Sonar ;
- **vide** : réponse valide sans élément, parce que la fonction n'existe pas dans Sonar ;
- **refusée (N)** : erreur Subsonic `N` avec un message qui nomme la raison.

Une méthode absente de ce tableau répond 0 `Unsupported method`. Un test lit ce tableau et vérifie que chaque méthode est servie avec ce statut (`apps/server-effect/src/subsonic/inventory.test.ts`).

| Méthode | Statut | Catégorie | Réponse ou erreur | Notes |
| --- | --- | --- | --- | --- |
| `ping` | implémentée | système | enveloppe vide | |
| `getLicense` | implémentée | système | `license { valid: true }` | |
| `getOpenSubsonicExtensions` | implémentée | système | `openSubsonicExtensions[]` | public ; voir Extensions |
| `tokenInfo` | implémentée | système | `tokenInfo { username }` | quel que soit le mode d'authentification |
| `getMusicFolders` | implémentée | navigation | `musicFolders.musicFolder[]` | un dossier `{ id: 1, name: "Sonar" }` |
| `getIndexes` | implémentée | navigation | `indexes { lastModified, ignoredArticles, index[].artist[] }` | `ifModifiedSince` (ms) ≥ `lastModified` → sans `index` |
| `getMusicDirectory` | implémentée | navigation | `directory { id, name, parent?, child[] }` | `1` → artistes, artiste → albums, album → pistes |
| `getGenres` | implémentée | navigation | `genres.genre[] { value, songCount, albumCount }` | tags de la facette `genre` |
| `getArtists` | implémentée | navigation | `artists { ignoredArticles, index[].artist[] }` | `ArtistID3` |
| `getArtist` | implémentée | navigation | `artist { …ArtistID3, album[] }` | albums où l'artiste est crédité |
| `getAlbum` | implémentée | navigation | `album { …AlbumID3, song[] }` | ordre disque/piste |
| `getSong` | implémentée | navigation | `song` | `Child` |
| `getVideos` | vide | navigation | `videos {}` | Sonar ne gère pas de vidéo |
| `getVideoInfo` | refusée (70) | navigation | `Video not found` | aucune vidéo |
| `getArtistInfo` | implémentée | navigation | `artistInfo { musicBrainzId?, similarArtist[] }` | voir Informations |
| `getArtistInfo2` | implémentée | navigation | `artistInfo2 { musicBrainzId?, similarArtist[] }` | `ArtistID3` |
| `getAlbumInfo` | implémentée | navigation | `albumInfo { musicBrainzId? }` | `id` d'album ou de piste |
| `getAlbumInfo2` | implémentée | navigation | `albumInfo { musicBrainzId? }` | `id` d'album |
| `getSimilarSongs` | implémentée | navigation | `similarSongs.song[]` | `id` de piste, d'album ou d'artiste ; `count` 50 |
| `getSimilarSongs2` | implémentée | navigation | `similarSongs2.song[]` | `id` d'artiste ou de piste ; `count` 50 |
| `getTopSongs` | implémentée | navigation | `topSongs.song[]` | `artist` (nom) ou `id` (`topSongsByArtistId`) ; `count` 50 |
| `getSonicSimilarTracks` | refusée (0) | navigation | `Sonic similarity is not supported` | pas d'analyse audio |
| `findSonicPath` | refusée (0) | navigation | `Sonic similarity is not supported` | pas d'analyse audio |
| `getAlbumList` | implémentée | listes | `albumList.album[]` | types ci-dessous |
| `getAlbumList2` | implémentée | listes | `albumList2.album[]` | types ci-dessous |
| `getRandomSongs` | implémentée | listes | `randomSongs.song[]` | `size` (10, max 500), `genre`, `fromYear`, `toYear` |
| `getSongsByGenre` | implémentée | listes | `songsByGenre.song[]` | nom ou alias du tag, sans casse ; `count` (10, max 500), `offset` |
| `getNowPlaying` | implémentée | listes | `nowPlaying.entry[]` | lectures en cours du compte seulement ; voir Lecture en cours |
| `getStarred` | implémentée | listes | `starred { artist[], album[], song[] }` | artistes `Artist`, albums `Child` dossier |
| `getStarred2` | implémentée | listes | `starred2 { artist[], album[], song[] }` | `ArtistID3`, `AlbumID3`, `Child` |
| `search` | implémentée | recherche | `searchResult { offset, totalHits, match[] }` | texte = `any`, sinon `title`, `album`, `artist` ; pistes ; `count` 20 |
| `search2` | implémentée | recherche | `searchResult2 { artist[], album[], song[] }` | mêmes paramètres que `search3` |
| `search3` | implémentée | recherche | `searchResult3 { artist[], album[], song[] }` | `query` vide ou `""` liste toute la bibliothèque |
| `getPlaylists` | implémentée | playlists | `playlists.playlist[]` | playlists du compte ; autre `username` → 50 |
| `getPlaylist` | implémentée | playlists | `playlist { …, entry[] }` | règles résolues |
| `createPlaylist` | implémentée | playlists | `playlist` | crée une playlist `manual` ; avec `playlistId`, remplace les pistes d'une playlist `manual` (`auto` et `hybrid` → 50) |
| `updatePlaylist` | implémentée | playlists | enveloppe vide | `manual` et `hybrid` ; `auto` → 50 ; `public` ignoré |
| `deletePlaylist` | implémentée | playlists | enveloppe vide | tout mode, compte propriétaire |
| `stream` | implémentée | médias | audio | voir Flux |
| `download` | implémentée | médias | fichier original | `Content-Disposition: attachment` |
| `hls` | refusée (0) | médias | `HLS is not supported` | utiliser `stream` (transcodage et `Range`) |
| `getCaptions` | refusée (70) | médias | `Video not found` | aucune vidéo |
| `getCoverArt` | implémentée | médias | image | album, piste, artiste, playlist ou pochette ; `size` arrondi à 64/128/256/512/1024 |
| `getLyrics` | implémentée | médias | `lyrics { artist?, title?, value? }` | première piste dont titre et artiste correspondent, sans casse ; `lyrics {}` sinon |
| `getLyricsBySongId` | implémentée | médias | `lyricsList.structuredLyrics[]` | `lang: "und"` |
| `getAvatar` | refusée (70) | médias | `Avatar not found` | Sonar n'a pas d'image de profil |
| `star` | implémentée | annotation | enveloppe vide | `id` (piste, album ou artiste), `albumId`, `artistId` |
| `unstar` | implémentée | annotation | enveloppe vide | mêmes paramètres |
| `setRating` | implémentée | annotation | enveloppe vide | `id` de piste, d'album ou d'artiste ; `rating` 0..5, 0 efface |
| `scrobble` | implémentée | annotation | enveloppe vide | `submission=false` → lecture en cours ; `true` → écoute `source=api` |
| `reportPlayback` | refusée (0) | annotation | `Playback reports are not supported` | `scrobble` reste la voie d'écoute |
| `getShares` | implémentée | partage | `shares.share[]` | liens du compte |
| `createShare` | implémentée | partage | `shares.share[]` | un seul `id` (piste, album ou playlist du compte) |
| `updateShare` | implémentée | partage | enveloppe vide | `description`, `expires` ; lien du compte, sinon 70 |
| `deleteShare` | implémentée | partage | enveloppe vide | lien du compte, sinon 70 |
| `getPodcasts` | vide | podcasts | `podcasts { channel: [] }` | podcasts hors du produit |
| `getNewestPodcasts` | vide | podcasts | `newestPodcasts { episode: [] }` | podcasts hors du produit |
| `getPodcastEpisode` | refusée (70) | podcasts | `Podcast episode not found` | aucun épisode |
| `refreshPodcasts` | refusée (0) | podcasts | `Podcasts are not supported` | |
| `createPodcastChannel` | refusée (0) | podcasts | `Podcasts are not supported` | |
| `deletePodcastChannel` | refusée (0) | podcasts | `Podcasts are not supported` | |
| `deletePodcastEpisode` | refusée (0) | podcasts | `Podcasts are not supported` | |
| `downloadPodcastEpisode` | refusée (0) | podcasts | `Podcasts are not supported` | |
| `jukeboxControl` | refusée (50) | jukebox | `Jukebox is not available` | `jukeboxRole: false` pour tous les comptes |
| `getInternetRadioStations` | implémentée | radio | `internetRadioStations.internetRadioStation[]` | tous les comptes lisent |
| `createInternetRadioStation` | implémentée | radio | enveloppe vide | propriétaire ; `streamUrl`, `name`, `homepageUrl` |
| `updateInternetRadioStation` | implémentée | radio | enveloppe vide | propriétaire |
| `deleteInternetRadioStation` | implémentée | radio | enveloppe vide | propriétaire |
| `getChatMessages` | vide | chat | `chatMessages { chatMessage: [] }` | pas de messagerie |
| `addChatMessage` | refusée (0) | chat | `Chat is not supported` | pas de messagerie |
| `getUser` | implémentée | comptes | `user` | soi-même ; le propriétaire lit tout compte |
| `getUsers` | implémentée | comptes | `users.user[]` | propriétaire |
| `createUser` | implémentée | comptes | enveloppe vide | propriétaire ; crée un membre |
| `updateUser` | implémentée | comptes | enveloppe vide | propriétaire ; `password` d'un membre |
| `deleteUser` | implémentée | comptes | enveloppe vide | propriétaire ; membre seulement |
| `changePassword` | implémentée | comptes | enveloppe vide | propriétaire sur un membre ; voir Comptes |
| `getBookmarks` | implémentée | signets | `bookmarks.bookmark[]` | signets du compte |
| `createBookmark` | implémentée | signets | enveloppe vide | `id` de piste, `position` (ms), `comment` |
| `deleteBookmark` | implémentée | signets | enveloppe vide | |
| `getPlayQueue` | implémentée | signets | `playQueue { current?, position, …, entry[] }` | enveloppe vide si aucune file |
| `savePlayQueue` | implémentée | signets | enveloppe vide | `id` (répété), `current`, `position` ; sans `id`, efface |
| `getPlayQueueByIndex` | implémentée | signets | `playQueueByIndex { currentIndex?, position, …, entry[] }` | extension `indexBasedQueue` |
| `savePlayQueueByIndex` | implémentée | signets | enveloppe vide | `currentIndex` hors file → 10 |
| `getScanStatus` | implémentée | scan | `scanStatus { scanning, count, folderCount, lastScan? }` | tous les comptes |
| `startScan` | implémentée | scan | `scanStatus` | propriétaire ; même job que `POST /api/v1/library/scan` |
| `getTranscodeDecision` | refusée (0) | transcodage | `Transcoding negotiation is not supported` | `stream` choisit le format |
| `getTranscodeStream` | refusée (0) | transcodage | `Transcoding negotiation is not supported` | |

Bilan : 66 implémentées, 4 vides, 17 refusées (87 méthodes).

### Extensions annoncées

`getOpenSubsonicExtensions` annonce seulement ce qui est servi : `formPost` 1, `apiKeyAuthentication` 1 (`tokenInfo` compris), `songLyrics` 1, `indexBasedQueue` 1, `topSongsByArtistId` 1 et `transcodeOffset` 1. Non annoncées : `transcoding`, `playbackReport`, `sonicSimilarity` et `getPodcastEpisode`.

### Types de liste d'albums

`getAlbumList` et `getAlbumList2` : `newest` (ajout décroissant), `random`, `frequent` (écoutes du compte), `recent` (dernière écoute du compte), `alphabeticalByName`, `alphabeticalByArtist`, `starred` (étoiles d'album du compte, plus récentes d'abord), `highest` (notes d'album du compte, plus haute d'abord, albums notés seulement), `byYear` (`fromYear` et `toYear` requis, ordre inversé si `fromYear > toYear`), `byGenre` (`genre` requis). Un autre type → 0. `size` 10 (max 500), `offset`.

## Annotations du compte

- **Étoile** : piste → favori de piste (ADR-0014), album → `album_stars`, artiste → `artist_stars`. `id` est résolu dans l'ordre piste, album, artiste ; un identifiant inconnu répond 70 sans rien écrire.
- **Note** (`setRating`) : 1 à 5 dans `track_ratings`, `album_ratings` ou `artist_ratings` ; 0 efface ; hors de 0..5 → 0.
- Ces lignes appartiennent au compte : un membre ne voit jamais les étoiles ni les notes d'un autre compte. `averageRating` n'est pas servi : dans un foyer de deux comptes, la moyenne révélerait la note de l'autre.

## Playlists

`createPlaylist` crée une playlist `manual`. Avec `playlistId`, il remplace les pistes d'une playlist `manual` ; une playlist `auto` ou `hybrid` répond 50. `updatePlaylist` accepte `name`, `comment` (vide efface) et les modifications de pistes :

- playlist `manual` : `songIndexToRemove` retire les pistes aux indices de la liste résolue, puis `songIdToAdd` ajoute les pistes sans doublon ;
- playlist `hybrid` : `songIdToAdd` épingle chaque piste (`pin`, dans l'ordre), en levant son exclusion éventuelle ; `songIndexToRemove` désépingle une piste épinglée ou exclut une piste issue de la règle (`exclusion`) ; une piste désépinglée que la règle couvre encore est aussi exclue, pour qu'elle disparaisse ; les indices se rapportent à la liste résolue avant modification ;
- playlist `auto` : 50.

Une piste inconnue dans `songIdToAdd` répond 70 sans rien modifier : nom, commentaire et pistes changent ensemble ou pas du tout.

`deletePlaylist` supprime une playlist de tout mode. `playlist.readonly` vaut `true` pour `auto` et `false` pour `manual` et `hybrid`.

## Lecture en cours

`scrobble` avec `submission=false` inscrit la piste comme lue maintenant par le compte et le client `c`, en mémoire du serveur (perdue au redémarrage). L'entrée expire après la durée de la piste plus 60 secondes, ou au prochain `submission=false` du même client. `getNowPlaying` rend les entrées non expirées **du compte appelant seulement**, même pour le propriétaire : les écoutes d'un compte sont privées ([ADR-0017](../../adr/0017-family-accounts.md)). `NowPlayingEntry` : le `Child` de la piste, plus `username`, `minutesAgo`, `playerId` (rang du client, à partir de 1) et `playerName` (`c`).

## File sauvegardée et signets

- Une file par compte : `play_queues` (index courant, position en ms, date, client `c`) et `play_queue_entries` (positions 0..n-1). 5 000 pistes au plus (au-delà → 0). Une piste peut apparaître plusieurs fois.
- `savePlayQueue` : `current` doit figurer dans les `id` (sinon 0), absent → première piste. `savePlayQueueByIndex` : `currentIndex` requis si un `id` est donné, entre 0 et n-1 (sinon 10), interdit sans `id` (10). Sans `id`, les deux effacent la file.
- `getPlayQueue` rend `current` = identifiant de la piste à l'index courant ; `getPlayQueueByIndex` rend `currentIndex`. Une piste retirée de la bibliothèque disparaît de la file ; si c'était la piste courante, la file n'a plus de piste courante.
- Un signet par piste et par compte (`bookmarks`), remplacé par `createBookmark`. `position` entier ≥ 0 requis (10 si absent).

## Partages

`createShare` crée un lien de [partage public](../features/P2-public-shares.md) (`share_links`), comme `POST /api/v1/shares` : un seul `id` (plusieurs → 0), piste existante, album, ou playlist du compte (sinon 70). `expires` (ms depuis l'époque) doit être dans le futur et au plus 365 jours plus tard (sinon 0) ; absent ou `0` → sans échéance. `description` (≤ 500 caractères) est stockée dans `share_links.description` et n'apparaît que sur cette surface. `share` : `id`, `url` (origine de la requête + `/share/<jeton>`, comme la page publique), `description`, `username`, `created`, `expires`, `visitCount: 0`, `entry[]` (pistes du lien). `getShares`, `updateShare` et `deleteShare` ne voient que les liens du compte appelant, propriétaire compris.

## Radios internet

Stations communes au serveur (`internet_radio_stations`). Tous les comptes lisent ; seul le propriétaire crée, modifie et supprime (sinon 50). `streamUrl` et `homepageUrl` doivent être des URL absolues `http` ou `https`, sans identifiants (`user:pass@`), de 2 048 caractères au plus (sinon 0) ; `name` 1..200 caractères. Sonar ne contacte jamais ces adresses : le client lit le flux directement. `internetRadioStation` : `id`, `name`, `streamUrl`, `homePageUrl`.

## Comptes

Les méthodes de gestion appellent les mêmes services que `/api/v1/users` ([ADR-0017](../../adr/0017-family-accounts.md)), donc les mêmes validations et transactions.

| Méthode | Appelant | Effet |
| --- | --- | --- |
| `getUsers` | propriétaire | tous les comptes |
| `createUser` | propriétaire | crée un membre ; `password` en clair ou `enc:` ; `email` et rôles ignorés ; `adminRole=true` → 0 |
| `updateUser` | propriétaire | `password` d'un membre = réinitialisation (sessions, lecteurs de transfert et mot de passe Subsonic révoqués) ; autres champs ignorés |
| `deleteUser` | propriétaire | suppression du membre et de toutes ses lignes |
| `changePassword` | propriétaire | réinitialisation du mot de passe d'un membre |

Un membre qui appelle ces méthodes reçoit 50. Viser le compte propriétaire (y compris `changePassword` sur soi) répond 50 : changer son propre mot de passe exige le mot de passe actuel, ce que Subsonic ne transmet pas (`PATCH /api/v1/auth/me`). Un nom inconnu → 70.

`user` : `username`, `scrobblingEnabled`, `adminRole` (propriétaire), `settingsRole`, `downloadRole`, `uploadRole: false`, `playlistRole`, `coverArtRole: false`, `commentRole: false`, `podcastRole: false`, `streamRole`, `jukeboxRole: false`, `shareRole: true`, `videoConversionRole: false`, `folder: [1]`.

## Scan

`getScanStatus` : `scanning` (un job `scan` en file ou en cours), `count` (pistes présentes), `folderCount: 1`, `lastScan` (fin du dernier scan réussi). `startScan` (propriétaire, sinon 50) lance le même job que `POST /api/v1/library/scan` ; si un scan tourne déjà, il répond l'état sans en lancer un autre. `fullScan=true` force un scan complet.

## Informations et similarité

- `getArtistInfo*` : `musicBrainzId` de l'artiste et `similarArtist[]` : artistes qui partagent le plus de tags (assertions d'artiste, de ses albums et de ses pistes), puis le nom ; `count` 20 (max 500). Sonar n'interroge aucun service tiers pour ces méthodes : pas de `biography`, `lastFmUrl` ni URL d'image.
- `getAlbumInfo*` : `musicBrainzId` de l'album seulement.
- `getSimilarSongs*` : le service de `GET /api/v1/tracks/{id}/similar`. Pour un album, la graine est sa première piste ; pour un artiste, sa piste la plus écoutée par le compte, sinon la première.
- `getTopSongs` : pistes de l'artiste (créditées sur la piste), par écoutes **du compte** décroissantes, puis titre. Un nom d'artiste inconnu rend une liste vide ; un `id` inconnu → 70.

## Correspondance des objets

`Child` (piste) : `id`, `parent` (album), `isDir: false`, `isVideo: false`, `title`, `album`, `artist` (artistes joints par ` · `), `track`, `discNumber`, `year`, `genre`, `coverArt` (album), `size`, `contentType`, `suffix`, `duration` (s), `bitRate` (kbit/s), `samplingRate`, `channelCount`, `path` (`Artiste/Album/fichier`), `created`, `albumId`, `artistId` (premier artiste), `type: "music"`, `mediaType: "song"`, `playCount`, `played`, `starred`, `userRating`, `bpm` (tag de la facette `bpm`), `replayGain { trackGain, trackPeak }` (depuis la sonie : `trackGain = -18 - LUFS`, `trackPeak` linéaire), `isrc[]`, `musicBrainzId`, `artists[]`, `displayArtist`, `albumArtists[]`, `displayAlbumArtist`, `genres[]`, `moods[]` (tags de la facette `mood`), `explicitStatus` (`explicit` ou `""`).

`Child` (album, dans `getAlbumList`, `getStarred` et `getMusicDirectory` d'un artiste) : `id`, `parent` (premier artiste), `isDir: true`, `title`, `name`, `album`, `artist`, `year`, `genre`, `coverArt`, `songCount`, `duration` (s), `created`, `albumId`, `artistId`, `playCount`, `played`, `starred`, `userRating`.

`AlbumID3` : `id`, `name`, `sortName`, `artist`, `artistId`, `coverArt`, `songCount`, `duration` (s), `playCount`, `played`, `created`, `starred`, `userRating`, `year`, `genre`, `genres[]`, `musicBrainzId`, `artists[]`, `displayArtist`, `releaseTypes[]`, `isCompilation`, `releaseDate { year, month?, day? }`.

`ArtistID3` : `id`, `name`, `sortName`, `albumCount`, `coverArt` (image d'artiste si présente), `musicBrainzId`, `starred`, `userRating`. `Artist` (`getStarred`, `getArtistInfo`, `searchResult2`) : `id`, `name`, `starred`, `userRating`.

`playlist` : `id`, `name`, `comment`, `owner`, `public: false`, `songCount`, `duration`, `created`, `changed`, `coverArt` (si présente), `readonly` (`true` pour `auto` seulement).

## Flux

| Demande | Résultat |
| --- | --- |
| sans `format` ni `maxBitRate`, `format=raw`, ou `maxBitRate` ≥ débit source | fichier original, `Range`/`HEAD`/`If-None-Match` |
| `format=opus` ou `format=ogg` | Opus `audio/ogg`, `maxBitRate` borné à 64..320 (défaut 256) |
| autre `format` (`mp3`, `aac`, `m4a`…) ou `maxBitRate` < débit source | AAC `audio/mp4`, même bornes |

`maxBitRate=0` signifie « sans limite ». `timeOffset` (secondes entières) fait commencer un transcode à cet instant : la réponse est un fichier complet, avec son propre `ETag` et ses `Range` ; au-delà de la fin, elle commence à la dernière seconde ; un fichier original l'ignore ; une valeur invalide → 0. `estimateContentLength` est ignoré. MP3 n'est pas produit.
