# Ticket S14-007 — Champs OpenSubsonic, navigation, infos, similarité et inventaire

Statut : à faire.

## Objectif

Enrichir les objets Subsonic/OpenSubsonic (`Child`, `AlbumID3`, `ArtistID3`, `Artist`), implémenter les méthodes de navigation, recherche legacy, paroles legacy, infos/similarité/top et méthodes vides/refusées, puis verrouiller l'inventaire par un test automatique.

## Hors périmètre

- Étoiles d'album/artiste, notes, file sauvegardée, signets et `getNowPlaying` (S14-008).
- Partages, radios, gestion des comptes et scan (S14-009).

## Dépendances

- S14-006.

## Critères d'acceptation

1. `Child`, `AlbumID3`, `ArtistID3` et `Artist` exposent les champs documentés dans `docs/spec/contract/subsonic.md` (`userRating`, `starred`, `played`, `playCount`, `bpm`, `replayGain`, `samplingRate`, `channelCount`, `isVideo`, `isrc[]`, `musicBrainzId`, `artists[]`, `displayArtist`, `albumArtists[]`, `displayAlbumArtist`, `genres[]`, `moods[]`, `explicitStatus`, `sortName`, `releaseTypes[]`, `isCompilation`, `releaseDate`) sans jamais servir `averageRating`.
2. Nouvelles méthodes : `tokenInfo`, `getIndexes` (`ifModifiedSince`), `getMusicDirectory` (id `1` → artistes), `search`, `search2`, `getArtistInfo`, `getArtistInfo2`, `getAlbumInfo`, `getAlbumInfo2`, `getSimilarSongs`, `getSimilarSongs2`, `getTopSongs` (par `artist` ou `id`), `getLyrics`, plus les 4 méthodes vides (`getVideos`, `getPodcasts`, `getNewestPodcasts`, `getChatMessages`) et les 17 méthodes refusées avec les codes exacts du contrat.
3. `getOpenSubsonicExtensions` annonce exactement `formPost`, `apiKeyAuthentication`, `songLyrics`, `indexBasedQueue`, `topSongsByArtistId` (version 1).
4. `apps/server-effect/src/subsonic/inventory.test.ts` lit `docs/spec/contract/subsonic.md` et vérifie que chaque méthode de l'inventaire est déclarée avec le même statut.
5. Tests HTTP Vitest XML + JSON couvrant chaque groupe de méthodes et cas d'erreur.

## Commande de vérification

```bash
pnpm --filter @sonar/server-effect test -- src/subsonic/inventory.test.ts src/http/subsonic-library.test.ts src/http/subsonic-browse-info.test.ts
```
