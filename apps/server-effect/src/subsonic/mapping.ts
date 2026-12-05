import { basename } from "node:path";
import type { ArtistDto, TrackDto } from "../library/read.ts";
import { originalContentType } from "../media/service.ts";
import type { Playlist } from "../repositories/playlists.ts";
import type { SubsonicAlbumRow } from "../repositories/subsonic.ts";
import type { SubsonicObject } from "./model.ts";

export const MUSIC_FOLDER_ID = 1;

const ARTIST_SEPARATOR = " · ";

const seconds = (milliseconds: number): number => Math.round(milliseconds / 1000);

const optional = <T>(value: T | null): T | undefined => (value === null ? undefined : value);

const joinedNames = (artists: ReadonlyArray<{ readonly name: string }>): string =>
  artists.map((artist) => artist.name).join(ARTIST_SEPARATOR);

const yearOf = (input: {
  readonly albumYear: number | null;
  readonly releaseDate: string | null;
}): number | undefined => {
  if (input.albumYear !== null) return input.albumYear;
  const parsed = Number.parseInt(input.releaseDate?.slice(0, 4) ?? "", 10);
  return Number.isInteger(parsed) ? parsed : undefined;
};

interface TrackExtra {
  readonly album_year: number | null;
  readonly starred_at: string | null;
}

export const toChild = (track: TrackDto, extra: TrackExtra | undefined): SubsonicObject => {
  const genres = track.tags
    .filter((assertion) => assertion.tag.facet === "genre" && !assertion.tag.hidden)
    .map((assertion) => assertion.tag.name);
  const uniqueGenres = [...new Set(genres)];
  const artistName = joinedNames(track.artists);
  return {
    id: track.id,
    parent: track.albumId,
    isDir: false,
    title: track.title,
    album: track.albumTitle,
    artist: artistName,
    track: optional(track.trackNo),
    discNumber: optional(track.discNo),
    year: yearOf({ albumYear: extra?.album_year ?? null, releaseDate: track.releaseDate }),
    genre: uniqueGenres[0],
    coverArt: track.coverId === null ? undefined : track.albumId,
    size: track.sizeBytes,
    contentType: originalContentType(track.format),
    suffix: track.format,
    duration: seconds(track.durationMs),
    bitRate: track.bitRate === null ? undefined : Math.round(track.bitRate / 1000),
    path: `${track.artists[0]?.name ?? "Unknown"}/${track.albumTitle}/${basename(track.path)}`,
    created: track.addedAt,
    albumId: track.albumId,
    artistId: track.artists[0]?.id,
    type: "music",
    mediaType: "song",
    playCount: track.playCount,
    played: optional(track.lastPlayedAt),
    starred: optional(extra?.starred_at ?? null),
    isrc: track.isrc === null ? undefined : [track.isrc],
    musicBrainzId: optional(track.mbid),
    artists: track.artists.map((artist) => ({ id: artist.id, name: artist.name })),
    displayArtist: artistName,
    genres: uniqueGenres.map((name) => ({ name })),
  };
};

export const toAlbumId3 = (album: SubsonicAlbumRow): SubsonicObject => {
  const artistName = joinedNames(album.artists);
  return {
    id: album.id,
    name: album.title,
    artist: artistName,
    artistId: album.artists[0]?.id,
    coverArt: album.coverId === null ? undefined : album.id,
    songCount: album.trackCount,
    duration: seconds(album.durationMs),
    created: album.addedAt,
    year: optional(album.year),
    genre: optional(album.genre),
    musicBrainzId: optional(album.mbid),
    artists: album.artists.map((artist) => ({ id: artist.id, name: artist.name })),
    displayArtist: artistName,
    releaseTypes: [album.releaseType],
    genres: album.genre === null ? [] : [{ name: album.genre }],
  };
};

export const toAlbumDirectoryChild = (album: SubsonicAlbumRow): SubsonicObject => ({
  id: album.id,
  parent: album.artists[0]?.id,
  isDir: true,
  title: album.title,
  name: album.title,
  album: album.title,
  artist: joinedNames(album.artists),
  year: optional(album.year),
  genre: optional(album.genre),
  coverArt: album.coverId === null ? undefined : album.id,
  songCount: album.trackCount,
  duration: seconds(album.durationMs),
  created: album.addedAt,
  albumId: album.id,
  artistId: album.artists[0]?.id,
});

export const toArtistId3 = (artist: ArtistDto): SubsonicObject => ({
  id: artist.id,
  name: artist.name,
  albumCount: artist.albumCount,
  coverArt: optional(artist.imageId),
  musicBrainzId: optional(artist.mbid),
  sortName: artist.sortName,
});

const indexLetterOf = (sortName: string): string => {
  const letter = sortName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .charAt(0)
    .toUpperCase();
  return /^[A-Z]$/.test(letter) ? letter : "#";
};

export const groupArtistsByLetter = (
  artists: ReadonlyArray<ArtistDto>,
): ReadonlyArray<SubsonicObject> => {
  const groups = new Map<string, Array<SubsonicObject>>();
  for (const artist of artists) {
    const letter = indexLetterOf(artist.sortName.length > 0 ? artist.sortName : artist.name);
    groups.set(letter, [...(groups.get(letter) ?? []), toArtistId3(artist)]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => (left === "#" ? 1 : right === "#" ? -1 : left.localeCompare(right)))
    .map(([name, entries]) => ({ name, artist: entries }));
};

export const toSubsonicPlaylist = (playlist: Playlist, owner: string): SubsonicObject => ({
  id: playlist.id,
  name: playlist.name,
  comment: optional(playlist.description),
  owner,
  public: false,
  songCount: playlist.itemCount,
  duration: seconds(playlist.durationMs),
  created: playlist.createdAt,
  changed: playlist.updatedAt,
  coverArt: optional(playlist.coverId),
  readonly: playlist.mode !== "manual",
});
