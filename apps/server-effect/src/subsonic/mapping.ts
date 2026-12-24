import { basename } from "node:path";
import { isPeerTrackPath, sanitizeSegment } from "../library/paths.ts";
import type { TrackDto } from "../library/read.ts";
import type { ArtistDto } from "../library/read-artists.ts";
import { originalContentType } from "../media/service.ts";
import type { Playlist } from "../repositories/playlists.ts";
import type { UserEntityAnnotations } from "../repositories/subsonic-state.ts";
import type { SubsonicAlbumRow, SubsonicTrackExtra } from "../repositories/subsonic.ts";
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

const fileNameOf = (track: TrackDto): string =>
  isPeerTrackPath(track.path)
    ? `${sanitizeSegment(track.title)}.${track.format}`
    : basename(track.path);

const bpmOf = (track: TrackDto, extra: SubsonicTrackExtra | undefined): number | undefined => {
  const tagBpm = track.tags.find(
    (assertion) => assertion.tag.facet === "bpm" && !assertion.tag.hidden,
  );
  if (tagBpm !== undefined) {
    const raw = tagBpm.value ?? tagBpm.tag.name;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  }
  if (
    extra?.bpm !== undefined &&
    extra.bpm !== null &&
    Number.isFinite(extra.bpm) &&
    extra.bpm > 0
  ) {
    return Math.round(extra.bpm);
  }
  return undefined;
};

const replayGainOf = (track: TrackDto): SubsonicObject | undefined => {
  if (track.loudnessLufs === null && track.loudnessPeakDb === null) return undefined;
  const trackGain =
    track.loudnessLufs === null ? undefined : Math.round((-18 - track.loudnessLufs) * 100) / 100;
  const trackPeak =
    track.loudnessPeakDb === null
      ? undefined
      : Math.round(10 ** (track.loudnessPeakDb / 20) * 1_000_000) / 1_000_000;
  return { trackGain, trackPeak };
};

const releaseDateOf = (input: {
  readonly releaseDate: string | null;
  readonly year: number | null;
}): SubsonicObject | undefined => {
  if (input.releaseDate !== null) {
    const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(input.releaseDate);
    if (match !== null) {
      const year = Number.parseInt(match[1] ?? "", 10);
      const month = match[2] === undefined ? undefined : Number.parseInt(match[2], 10);
      const day = match[3] === undefined ? undefined : Number.parseInt(match[3], 10);
      return { year, month, day };
    }
  }
  return input.year === null ? undefined : { year: input.year };
};

export const toChild = (track: TrackDto, extra: SubsonicTrackExtra | undefined): SubsonicObject => {
  const uniqueGenres = [
    ...new Set(
      track.tags
        .filter((assertion) => assertion.tag.facet === "genre" && !assertion.tag.hidden)
        .map((assertion) => assertion.tag.name),
    ),
  ];
  const uniqueMoods = [
    ...new Set(
      track.tags
        .filter((assertion) => assertion.tag.facet === "mood" && !assertion.tag.hidden)
        .map((assertion) => assertion.tag.name),
    ),
  ];
  const artistName = joinedNames(track.artists);
  const albumArtists = extra?.albumArtists ?? [];
  const displayAlbumArtist = albumArtists.length > 0 ? joinedNames(albumArtists) : undefined;
  return {
    id: track.id,
    parent: track.albumId,
    isDir: false,
    isVideo: false,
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
    samplingRate: optional(track.sampleRate),
    channelCount: optional(track.channels),
    path: `${track.artists[0]?.name ?? "Unknown"}/${track.albumTitle}/${fileNameOf(track)}`,
    created: track.addedAt,
    albumId: track.albumId,
    artistId: track.artists[0]?.id,
    type: "music",
    mediaType: "song",
    playCount: track.playCount,
    played: optional(track.lastPlayedAt),
    starred: optional(extra?.starred_at ?? null),
    userRating: optional(extra?.user_rating ?? null),
    bpm: bpmOf(track, extra),
    replayGain: replayGainOf(track),
    isrc: track.isrc === null ? undefined : [track.isrc],
    musicBrainzId: optional(track.mbid),
    artists: track.artists.map((artist) => ({ id: artist.id, name: artist.name })),
    displayArtist: artistName,
    albumArtists: albumArtists.map((artist) => ({ id: artist.id, name: artist.name })),
    displayAlbumArtist,
    genres: uniqueGenres.map((name) => ({ name })),
    moods: uniqueMoods,
    explicitStatus: track.explicit ? "explicit" : "",
  };
};

export const toAlbumId3 = (album: SubsonicAlbumRow): SubsonicObject => {
  const artistName = joinedNames(album.artists);
  return {
    id: album.id,
    name: album.title,
    sortName: album.sortTitle,
    artist: artistName,
    artistId: album.artists[0]?.id,
    coverArt: album.coverId === null ? undefined : album.id,
    songCount: album.trackCount,
    duration: seconds(album.durationMs),
    playCount: album.playCount,
    played: optional(album.lastPlayedAt),
    created: album.addedAt,
    starred: optional(album.starredAt),
    userRating: optional(album.userRating),
    year: optional(album.year),
    genre: optional(album.genre),
    genres: album.genres.map((name) => ({ name })),
    musicBrainzId: optional(album.mbid),
    artists: album.artists.map((artist) => ({ id: artist.id, name: artist.name })),
    displayArtist: artistName,
    releaseTypes: [album.releaseType],
    isCompilation: album.releaseType === "compilation",
    releaseDate: releaseDateOf({ releaseDate: album.releaseDate, year: album.year }),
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
  playCount: album.playCount,
  played: optional(album.lastPlayedAt),
  starred: optional(album.starredAt),
  userRating: optional(album.userRating),
});

export const toArtistId3 = (
  artist: ArtistDto,
  annotations?: UserEntityAnnotations,
): SubsonicObject => ({
  id: artist.id,
  name: artist.name,
  sortName: artist.sortName,
  albumCount: artist.albumCount,
  coverArt: optional(artist.imageId),
  musicBrainzId: optional(artist.mbid),
  starred: optional(annotations?.starredAt ?? null),
  userRating: optional(annotations?.rating ?? null),
});

export const toArtist = (
  artist: Pick<ArtistDto, "id" | "name">,
  annotations?: UserEntityAnnotations,
): SubsonicObject => ({
  id: artist.id,
  name: artist.name,
  starred: optional(annotations?.starredAt ?? null),
  userRating: optional(annotations?.rating ?? null),
});

export const toArtistDirectoryChild = (
  artist: ArtistDto,
  annotations?: UserEntityAnnotations,
): SubsonicObject => ({
  id: artist.id,
  parent: String(MUSIC_FOLDER_ID),
  isDir: true,
  title: artist.name,
  name: artist.name,
  starred: optional(annotations?.starredAt ?? null),
  userRating: optional(annotations?.rating ?? null),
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
  annotations?: ReadonlyMap<string, UserEntityAnnotations>,
): ReadonlyArray<SubsonicObject> => {
  const groups = new Map<string, Array<SubsonicObject>>();
  for (const artist of artists) {
    const letter = indexLetterOf(artist.sortName.length > 0 ? artist.sortName : artist.name);
    groups.set(letter, [
      ...(groups.get(letter) ?? []),
      toArtistId3(artist, annotations?.get(artist.id)),
    ]);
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
