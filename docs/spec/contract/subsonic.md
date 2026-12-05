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
| 0 | Méthode inconnue, `jsonp`, étoile d'album ou d'artiste, format de paramètre invalide |
| 10 | Paramètre requis manquant (identifiants compris, `byYear` sans `fromYear` et `toYear`) |
| 40 | Identifiants refusés, ou trop d'échecs (message `Too many failed attempts`) |
| 43 | `apiKey` avec `u`, `t` ou `p`, ou `p` avec `t` |
| 44 | `apiKey` inconnu ou révoqué |
| 50 | Écriture d'une playlist `auto` ou `hybrid`, ou lecture d'un autre compte par un membre |
| 70 | Piste, album, artiste, playlist, genre ou pochette inconnus |

## Authentification

| Paramètres | Secret vérifié |
| --- | --- |
| `apiKey` | Mot de passe Subsonic du compte |
| `u` + `t` + `s` | Mot de passe Subsonic du compte : `t = md5(motDePasse + s)` en hexadécimal |
| `u` + `p` | Mot de passe Subsonic, sinon mot de passe de connexion ; `p` en clair ou `enc:` + hexadécimal UTF-8 |

`getOpenSubsonicExtensions` ne demande pas d'authentification. Une méthode inconnue répond 0 seulement après une authentification valide. Un `s` vide compte comme absent (10).

## Méthodes prises en charge

| Méthode | Paramètres | Réponse | Notes |
| --- | --- | --- | --- |
| `ping` | — | enveloppe vide | |
| `getLicense` | — | `license { valid: true }` | |
| `getOpenSubsonicExtensions` | — | `openSubsonicExtensions[]` | `formPost` 1, `apiKeyAuthentication` 1, `songLyrics` 1 ; public |
| `getMusicFolders` | — | `musicFolders.musicFolder[]` | un dossier `{ id: 1, name: "Sonar" }` |
| `getIndexes` | `musicFolderId` ignoré | `indexes { lastModified, ignoredArticles, index[].artist[] }` | index par première lettre du nom de tri, `#` hors A-Z |
| `getArtists` | `musicFolderId` ignoré | `artists { ignoredArticles, index[].artist[] }` | `ArtistID3` |
| `getArtist` | `id` | `artist { …ArtistID3, album[] }` | albums où l'artiste est crédité |
| `getAlbum` | `id` | `album { …AlbumID3, song[] }` | pistes dans l'ordre disque/piste |
| `getSong` | `id` | `song` | `Child` |
| `getMusicDirectory` | `id` | `directory { id, name, parent?, child[] }` | artiste → albums (`isDir`), album → pistes |
| `getAlbumList` / `getAlbumList2` | `type`, `size` (10, max 500), `offset`, `fromYear`, `toYear`, `genre` | `albumList.album[]` / `albumList2.album[]` | types ci-dessous |
| `getRandomSongs` | `size` (10, max 500), `genre`, `fromYear`, `toYear` | `randomSongs.song[]` | |
| `search3` | `query`, `artistCount`/`albumCount`/`songCount` (20, max 500), `*Offset` | `searchResult3 { artist[], album[], song[] }` | `query` vide ou `""` liste toute la bibliothèque (synchronisation) |
| `getGenres` | — | `genres.genre[] { value, songCount, albumCount }` | tags de la facette `genre` |
| `getSongsByGenre` | `genre`, `count` (10, max 500), `offset` | `songsByGenre.song[]` | nom ou alias du tag, sans casse |
| `stream` | `id`, `maxBitRate`, `format` | audio | voir Flux |
| `download` | `id` | fichier original | `Content-Disposition: attachment` |
| `getCoverArt` | `id`, `size` | image | album, piste, artiste (image), playlist ou pochette ; `size` 16..2048 arrondi à 64/128/256/512/1024, JPEG |
| `getLyricsBySongId` | `id` | `lyricsList.structuredLyrics[]` | `lang: "und"`, vide si aucune parole |
| `star` / `unstar` | `id` (répété) | enveloppe vide | pistes seulement ; `albumId`/`artistId` → 0 |
| `getStarred2` | — | `starred2 { artist[], album[], song[] }` | `artist` et `album` toujours vides |
| `scrobble` | `id` (répété), `time` (ms, répété), `submission` | enveloppe vide | `submission=false` n'écrit rien |
| `getPlaylists` | `username` | `playlists.playlist[]` | playlists du compte ; autre `username` → 50 |
| `getPlaylist` | `id` | `playlist { …, entry[] }` | règles résolues |
| `createPlaylist` | `name` ou `playlistId`, `songId` (répété) | `playlist` | crée une playlist `manual` ; avec `playlistId`, remplace ses pistes ; un morceau répété n'apparaît qu'une fois |
| `updatePlaylist` | `playlistId`, `name`, `comment`, `songIdToAdd`, `songIndexToRemove` | enveloppe vide | `manual` seulement ; `public` ignoré |
| `deletePlaylist` | `id` | enveloppe vide | tout mode, compte propriétaire |
| `getUser` | `username` | `user` | soi-même ; le propriétaire peut lire un autre compte |

Types de `getAlbumList2` : `newest` (ajout décroissant), `random`, `frequent` (écoutes du compte), `recent` (dernière écoute du compte), `alphabeticalByName`, `alphabeticalByArtist`, `starred` (toujours vide : pas de favori d'album), `byYear` (`fromYear` et `toYear` requis, ordre inversé si `fromYear > toYear`), `byGenre` (`genre` requis). `highest` est accepté et rend la liste `frequent` (Sonar n'a pas de note). Un autre type → 0.

## Correspondance des objets

`Child` (piste) : `id`, `parent` (album), `isDir: false`, `title`, `album`, `artist` (artistes joints par ` · `), `track`, `discNumber`, `year`, `genre`, `coverArt` (album), `size`, `contentType`, `suffix`, `duration` (s), `bitRate` (kbit/s), `path` (`Artiste/Album/fichier`), `created`, `albumId`, `artistId` (premier artiste), `type: "music"`, `mediaType: "song"`, `playCount`, `played`, `starred` (si favori), `isrc[]`, `musicBrainzId`, `artists[]`, `displayArtist`, `genres[]`.

`Child` (album, dans `getAlbumList` et `getMusicDirectory` d'un artiste) : `id`, `parent` (premier artiste), `isDir: true`, `title`, `name` (même valeur que `title`, comme l'exemple OpenSubsonic d'`albumList`), `album`, `artist`, `year`, `genre`, `coverArt`, `songCount`, `duration` (s), `created`, `albumId`, `artistId`.

`AlbumID3` : `id`, `name`, `artist`, `artistId`, `coverArt`, `songCount`, `duration` (s), `created`, `year`, `genre`, `musicBrainzId`, `artists[]`, `displayArtist`, `releaseTypes[]`.

`ArtistID3` : `id`, `name`, `albumCount`, `coverArt` (image d'artiste si présente), `musicBrainzId`, `sortName`.

`playlist` : `id`, `name`, `comment`, `owner`, `public: false`, `songCount`, `duration`, `created`, `changed`, `coverArt` (si présente), `readonly` (`true` hors `manual`).

## Flux

| Demande | Résultat |
| --- | --- |
| sans `format` ni `maxBitRate`, `format=raw`, ou `maxBitRate` ≥ débit source | fichier original, `Range`/`HEAD`/`If-None-Match` |
| `format=opus` ou `format=ogg` | Opus `audio/ogg`, `maxBitRate` borné à 64..320 (défaut 256) |
| autre `format` (`mp3`, `aac`, `m4a`…) ou `maxBitRate` < débit source | AAC `audio/mp4`, même bornes |

`maxBitRate=0` signifie « sans limite ». `timeOffset` et `estimateContentLength` sont ignorés.

## Non pris en charge

Podcasts, radios internet, jukebox, partages Subsonic, vidéos, chat, signets, file sauvegardée (`getPlayQueue`), notes (`setRating`), `getNowPlaying`, `getArtistInfo*`, `getAlbumInfo*`, `getSimilarSongs*`, `getTopSongs`, `search`/`search2`, `getStarred`, `getLyrics`, gestion des utilisateurs (`createUser`, `updateUser`, `deleteUser`, `changePassword`, `getUsers`), `startScan`/`getScanStatus`, `tokenInfo`, transcodage MP3. Une méthode absente répond l'erreur 0 `Unsupported method`.
