import { Effect, Option } from "effect";
import {
  getArtist,
  libraryStats,
  listAlbums,
  listArtists,
  listTracks,
  tracksByIds,
} from "../library/read.ts";
import * as repository from "../repositories/subsonic.ts";
import {
  groupArtistsByLetter,
  MUSIC_FOLDER_ID,
  toAlbumDirectoryChild,
  toAlbumId3,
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

const loadAlbums = (ids: ReadonlyArray<string>) =>
  repository.albumsByIds(ids).pipe(Effect.map((albums) => albums.map(toAlbumId3)));

const allArtists = listArtists({ q: undefined, sort: "name", limit: ALL, offset: 0 });

export const getMusicFolders = () =>
  Effect.succeed({ musicFolders: { musicFolder: [{ id: MUSIC_FOLDER_ID, name: "Sonar" }] } });

export const getArtists = Effect.fn("Subsonic.getArtists")(function* () {
  const artists = yield* allArtists;
  return { artists: { ignoredArticles: "", index: groupArtistsByLetter(artists.items) } };
});

export const getIndexes = Effect.fn("Subsonic.getIndexes")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const artists = yield* allArtists;
  const stats = yield* libraryStats(input.userId);
  const lastModified = stats.lastScanAt === null ? 0 : Date.parse(stats.lastScanAt);
  return {
    indexes: {
      lastModified: Number.isFinite(lastModified) ? lastModified : 0,
      ignoredArticles: "",
      index: groupArtistsByLetter(artists.items),
    },
  };
});

export const getArtistDetail = Effect.fn("Subsonic.getArtist")(function* (params: SubsonicParams) {
  const id = yield* requiredParam(params, "id");
  const artist = yield* getArtist(id);
  const albums = yield* loadAlbums(yield* repository.albumIdsForArtist(id));
  return { artist: { ...toArtistId3(artist), albumCount: albums.length, album: albums } };
});

const requireAlbum = (id: string) =>
  Effect.gen(function* () {
    const albums = yield* repository.albumsByIds([id]);
    const album = albums[0];
    if (album === undefined) return yield* notFound("Album");
    return album;
  });

export const getAlbumDetail = Effect.fn("Subsonic.getAlbum")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const id = yield* requiredParam(input.params, "id");
  const album = yield* requireAlbum(id);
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
  const albums = yield* repository.albumsByIds([id]);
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
  const artistAlbums = yield* repository.albumsByIds(yield* repository.albumIdsForArtist(id));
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

const LIST_ORDERS: Readonly<Record<string, repository.AlbumListOrder | null>> = {
  newest: "newest",
  random: "random",
  frequent: "frequent",
  highest: "frequent",
  recent: "recent",
  alphabeticalByName: "name",
  alphabeticalByArtist: "artist",
  byGenre: "name",
  starred: null,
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
    if (order === null || (genre !== null && genre.tagId === null)) return [];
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
  return { albumList2: { album: yield* loadAlbums(yield* albumListIds(input)) } };
});

export const getAlbumList = Effect.fn("Subsonic.getAlbumList")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const albums = yield* repository.albumsByIds(yield* albumListIds(input));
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

export const search3 = Effect.fn("Subsonic.search3")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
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
  const albums = yield* listAlbums({
    q,
    artistId: undefined,
    year: undefined,
    releaseType: undefined,
    sort: "title",
    limit: albumCount,
    offset: yield* offsetParam(params, "albumOffset"),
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
  return {
    searchResult3: {
      artist: artists.items.map(toArtistId3),
      album: yield* loadAlbums(albums.items.map((album) => album.id)),
      song: yield* loadChildren({
        trackIds: tracks.map((track) => track.id),
        userId: input.userId,
      }),
    },
  };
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
