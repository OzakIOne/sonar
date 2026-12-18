import { Effect, Option } from "effect";
import { libraryStats, listAlbums, listTracks, tracksByIds } from "../library/read.ts";
import { getArtist, listArtists } from "../library/read-artists.ts";
import * as state from "../repositories/subsonic-state.ts";
import * as repository from "../repositories/subsonic.ts";
import {
  groupArtistsByLetter,
  MUSIC_FOLDER_ID,
  toAlbumDirectoryChild,
  toAlbumId3,
  toArtist,
  toArtistDirectoryChild,
  toArtistId3,
  toChild,
} from "./mapping.ts";
import {
  countParam,
  integerParam,
  notFound,
  offsetParam,
  requiredParam,
  subsonicError,
  SubsonicErrorCode,
  type SubsonicParams,
} from "./model.ts";

const ALL = Number.MAX_SAFE_INTEGER;
const MAX_MILLIS = 253_402_300_799_000;

export const loadChildren = Effect.fn("Subsonic.loadChildren")(function* (input: {
  readonly trackIds: ReadonlyArray<string>;
  readonly userId: string;
}) {
  const tracks = yield* tracksByIds(input.trackIds, input.userId);
  const extras = yield* repository.trackExtras({
    trackIds: tracks.map((track) => track.id),
    userId: input.userId,
  });
  return tracks.map((track) => toChild(track, extras.get(track.id)));
});

export const loadAlbums = (input: {
  readonly ids: ReadonlyArray<string>;
  readonly userId: string;
}) => repository.albumsByIds(input).pipe(Effect.map((albums) => albums.map(toAlbumId3)));

const allArtists = listArtists({ q: undefined, sort: "name", limit: ALL, offset: 0 });

export const getMusicFolders = () =>
  Effect.succeed({ musicFolders: { musicFolder: [{ id: MUSIC_FOLDER_ID, name: "Sonar" }] } });

export const getArtists = Effect.fn("Subsonic.getArtists")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const artists = yield* allArtists;
  const annotations = yield* state.artistAnnotations({
    userId: input.userId,
    artistIds: artists.items.map((artist) => artist.id),
  });
  return {
    artists: { ignoredArticles: "", index: groupArtistsByLetter(artists.items, annotations) },
  };
});

export const getIndexes = Effect.fn("Subsonic.getIndexes")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const stats = yield* libraryStats(input.userId);
  const parsed = stats.lastScanAt === null ? 0 : Date.parse(stats.lastScanAt);
  const lastModified = Number.isFinite(parsed) ? parsed : 0;
  const ifModifiedSince = yield* integerParam(input.params, {
    name: "ifModifiedSince",
    min: 0,
    max: MAX_MILLIS,
  });
  if (Option.isSome(ifModifiedSince) && ifModifiedSince.value >= lastModified) {
    return { indexes: { lastModified, ignoredArticles: "" } };
  }
  const artists = yield* allArtists;
  const annotations = yield* state.artistAnnotations({
    userId: input.userId,
    artistIds: artists.items.map((artist) => artist.id),
  });
  return {
    indexes: {
      lastModified,
      ignoredArticles: "",
      index: groupArtistsByLetter(artists.items, annotations),
    },
  };
});

export const getArtistDetail = Effect.fn("Subsonic.getArtist")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const id = yield* requiredParam(input.params, "id");
  const artist = yield* getArtist(id);
  const annotations = yield* state.artistAnnotations({ userId: input.userId, artistIds: [id] });
  const albums = yield* loadAlbums({
    ids: yield* repository.albumIdsForArtist(id),
    userId: input.userId,
  });
  return {
    artist: {
      ...toArtistId3(artist, annotations.get(id)),
      albumCount: albums.length,
      album: albums,
    },
  };
});

const requireAlbum = (input: { readonly id: string; readonly userId: string }) =>
  Effect.gen(function* () {
    const albums = yield* repository.albumsByIds({ ids: [input.id], userId: input.userId });
    const album = albums[0];
    if (album === undefined) return yield* notFound("Album");
    return album;
  });

export const getAlbumDetail = Effect.fn("Subsonic.getAlbum")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const id = yield* requiredParam(input.params, "id");
  const album = yield* requireAlbum({ id, userId: input.userId });
  const song = yield* loadChildren({
    trackIds: yield* repository.trackIdsForAlbum(id),
    userId: input.userId,
  });
  return { album: { ...toAlbumId3(album), song } };
});

export const getSong = Effect.fn("Subsonic.getSong")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const id = yield* requiredParam(input.params, "id");
  const songs = yield* loadChildren({ trackIds: [id], userId: input.userId });
  const song = songs[0];
  if (song === undefined) return yield* notFound("Song");
  return { song };
});

export const getMusicDirectory = Effect.fn("Subsonic.getMusicDirectory")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const id = yield* requiredParam(input.params, "id");
  if (id === String(MUSIC_FOLDER_ID)) {
    const artists = yield* allArtists;
    const annotations = yield* state.artistAnnotations({
      userId: input.userId,
      artistIds: artists.items.map((artist) => artist.id),
    });
    return {
      directory: {
        id: String(MUSIC_FOLDER_ID),
        name: "Sonar",
        child: artists.items.map((artist) =>
          toArtistDirectoryChild(artist, annotations.get(artist.id)),
        ),
      },
    };
  }
  const albums = yield* repository.albumsByIds({ ids: [id], userId: input.userId });
  const album = albums[0];
  if (album !== undefined) {
    const child = yield* loadChildren({
      trackIds: yield* repository.trackIdsForAlbum(id),
      userId: input.userId,
    });
    return {
      directory: { id: album.id, name: album.title, parent: album.artists[0]?.id, child },
    };
  }
  const artist = yield* getArtist(id);
  const artistAlbums = yield* repository.albumsByIds({
    ids: yield* repository.albumIdsForArtist(id),
    userId: input.userId,
  });
  return {
    directory: {
      id: artist.id,
      name: artist.name,
      parent: String(MUSIC_FOLDER_ID),
      child: artistAlbums.map(toAlbumDirectoryChild),
    },
  };
});

const yearRange = (params: SubsonicParams) =>
  Effect.gen(function* () {
    const from = yield* integerParam(params, { name: "fromYear", min: 0, max: 9999 });
    const to = yield* integerParam(params, { name: "toYear", min: 0, max: 9999 });
    if (Option.isNone(from) || Option.isNone(to)) return null;
    return { from: from.value, to: to.value };
  });

const genreTagOf = (params: SubsonicParams) =>
  Effect.gen(function* () {
    const genre = params.first("genre");
    if (genre === undefined || genre.length === 0) return { requested: false, tagId: null };
    const tagId = yield* repository.findGenreTagId(genre);
    return { requested: true, tagId: Option.getOrNull(tagId) };
  });

const LIST_ORDERS: Readonly<Record<string, repository.AlbumListOrder>> = {
  newest: "newest",
  random: "random",
  frequent: "frequent",
  highest: "highest",
  recent: "recent",
  alphabeticalByName: "name",
  alphabeticalByArtist: "artist",
  byGenre: "name",
  starred: "starred",
};

const YEAR_ASCENDING: repository.AlbumListOrder = "yearAscending";
const YEAR_DESCENDING: repository.AlbumListOrder = "yearDescending";

const albumOrderOf = (input: {
  readonly type: string;
  readonly years: { readonly from: number; readonly to: number } | null;
}) =>
  Effect.gen(function* () {
    if (input.type === "byYear") {
      if (input.years === null) {
        return yield* subsonicError(
          SubsonicErrorCode.missingParameter,
          "Required parameters are missing: fromYear and toYear",
        );
      }
      return input.years.from <= input.years.to ? YEAR_ASCENDING : YEAR_DESCENDING;
    }
    const order = Object.hasOwn(LIST_ORDERS, input.type) ? LIST_ORDERS[input.type] : undefined;
    if (order === undefined) {
      return yield* subsonicError(
        SubsonicErrorCode.generic,
        `Unsupported album list type: ${input.type}`,
      );
    }
    return order;
  });

const albumListIds = (input: { readonly params: SubsonicParams; readonly userId: string }) =>
  Effect.gen(function* () {
    const type = yield* requiredParam(input.params, "type");
    const years = type === "byYear" ? yield* yearRange(input.params) : null;
    const order = yield* albumOrderOf({ type, years });
    const genre = type === "byGenre" ? yield* genreTagOf(input.params) : null;
    if (type === "byGenre" && genre?.requested !== true) {
      return yield* subsonicError(
        SubsonicErrorCode.missingParameter,
        "Required parameter is missing: genre",
      );
    }
    if (genre !== null && genre.tagId === null) return [];
    return yield* repository.albumIdsForList({
      order,
      userId: input.userId,
      size: yield* countParam(input.params, { name: "size", fallback: 10 }),
      offset: yield* offsetParam(input.params, "offset"),
      years,
      genreTagId: genre?.tagId ?? null,
    });
  });

export const getAlbumList2 = Effect.fn("Subsonic.getAlbumList2")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  return {
    albumList2: {
      album: yield* loadAlbums({ ids: yield* albumListIds(input), userId: input.userId }),
    },
  };
});

export const getAlbumList = Effect.fn("Subsonic.getAlbumList")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const albums = yield* repository.albumsByIds({
    ids: yield* albumListIds(input),
    userId: input.userId,
  });
  return { albumList: { album: albums.map(toAlbumDirectoryChild) } };
});

export const getRandomSongs = Effect.fn("Subsonic.getRandomSongs")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const genre = yield* genreTagOf(input.params);
  if (genre.requested && genre.tagId === null) return { randomSongs: { song: [] } };
  const ids = yield* repository.randomTrackIds({
    size: yield* countParam(input.params, { name: "size", fallback: 10 }),
    genreTagId: genre.tagId,
    years: yield* yearRange(input.params),
  });
  return { randomSongs: { song: yield* loadChildren({ trackIds: ids, userId: input.userId }) } };
});

const searchText = (raw: string | undefined): string | undefined => {
  const trimmed = (raw ?? "").replace(/^"+|"+$/g, "").trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

const runSearch = (input: { readonly params: SubsonicParams; readonly userId: string }) =>
  Effect.gen(function* () {
    const params = input.params;
    const q = searchText(params.first("query"));
    const artistCount = yield* countParam(params, { name: "artistCount", fallback: 20 });
    const albumCount = yield* countParam(params, { name: "albumCount", fallback: 20 });
    const songCount = yield* countParam(params, { name: "songCount", fallback: 20 });
    const artists = yield* listArtists({
      q,
      sort: "name",
      limit: artistCount,
      offset: yield* offsetParam(params, "artistOffset"),
    });
    const artistAnnotations = yield* state.artistAnnotations({
      userId: input.userId,
      artistIds: artists.items.map((artist) => artist.id),
    });
    const albums = yield* listAlbums({
      q,
      artistId: undefined,
      year: undefined,
      releaseType: undefined,
      sort: "title",
      limit: albumCount,
      offset: yield* offsetParam(params, "albumOffset"),
    });
    const albumRows = yield* repository.albumsByIds({
      ids: albums.items.map((album) => album.id),
      userId: input.userId,
    });
    const songOffset = yield* offsetParam(params, "songOffset");
    const tracks =
      songCount === 0
        ? []
        : (yield* listTracks({
            q,
            albumId: undefined,
            artistId: undefined,
            tagId: undefined,
            sort: q === undefined ? "title" : undefined,
            limit: songCount,
            offset: songOffset,
            userId: input.userId,
          })).items;
    const song = yield* loadChildren({
      trackIds: tracks.map((track) => track.id),
      userId: input.userId,
    });
    return { artists: artists.items, artistAnnotations, albumRows, song };
  });

export const search3 = Effect.fn("Subsonic.search3")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const found = yield* runSearch(input);
  return {
    searchResult3: {
      artist: found.artists.map((artist) =>
        toArtistId3(artist, found.artistAnnotations.get(artist.id)),
      ),
      album: found.albumRows.map(toAlbumId3),
      song: found.song,
    },
  };
});

export const search2 = Effect.fn("Subsonic.search2")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const found = yield* runSearch(input);
  return {
    searchResult2: {
      artist: found.artists.map((artist) =>
        toArtist(artist, found.artistAnnotations.get(artist.id)),
      ),
      album: found.albumRows.map(toAlbumDirectoryChild),
      song: found.song,
    },
  };
});

export const search = Effect.fn("Subsonic.search")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const count = yield* countParam(input.params, { name: "count", fallback: 20 });
  const offset = yield* offsetParam(input.params, "offset");
  const newerThan = yield* integerParam(input.params, {
    name: "newerThan",
    min: 0,
    max: MAX_MILLIS,
  });
  const result = yield* repository.searchLegacyTracks({
    any: searchText(input.params.first("any")),
    title: searchText(input.params.first("title")),
    album: searchText(input.params.first("album")),
    artist: searchText(input.params.first("artist")),
    newerThanIso: Option.isSome(newerThan)
      ? new Date(newerThan.value).toISOString().replace(".000Z", "Z")
      : undefined,
    count,
    offset,
  });
  const match = yield* loadChildren({ trackIds: result.trackIds, userId: input.userId });
  return { searchResult: { offset, totalHits: result.totalHits, match } };
});

export const getGenres = Effect.fn("Subsonic.getGenres")(function* () {
  const genres = yield* repository.listGenres();
  return {
    genres: {
      genre: genres.map((genre) => ({
        value: genre.name,
        songCount: genre.songCount,
        albumCount: genre.albumCount,
      })),
    },
  };
});

export const getSongsByGenre = Effect.fn("Subsonic.getSongsByGenre")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const genre = yield* requiredParam(input.params, "genre");
  const tagId = yield* repository.findGenreTagId(genre);
  if (Option.isNone(tagId)) return yield* notFound("Genre");
  const ids = yield* repository.genreTrackIds({
    tagId: tagId.value,
    count: yield* countParam(input.params, { name: "count", fallback: 10 }),
    offset: yield* offsetParam(input.params, "offset"),
  });
  return { songsByGenre: { song: yield* loadChildren({ trackIds: ids, userId: input.userId }) } };
});
