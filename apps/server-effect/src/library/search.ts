import { Effect, Option } from "effect";
import { listTags } from "../repositories/tags.ts";
import { compileTrackFilter } from "./query.ts";
import { listAlbums, listTracks } from "./read.ts";
import { listArtists } from "./read-artists.ts";
import { splitSearchQuery } from "./search-filters.ts";

type SearchType = "track" | "album" | "artist" | "tag";

interface TopResult {
  readonly type: SearchType;
  readonly id: string;
}

export const foldText = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const pickTopResult = (input: {
  readonly query: string;
  readonly tracks: ReadonlyArray<{ readonly id: string }>;
  readonly albums: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly artists: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly tags: ReadonlyArray<{ readonly id: string }>;
}): TopResult | null => {
  const needle = foldText(input.query);
  if (needle.length > 0) {
    const artist = input.artists.find((candidate) => foldText(candidate.name) === needle);
    if (artist !== undefined) return { type: "artist", id: artist.id };
    const album = input.albums.find((candidate) => foldText(candidate.title) === needle);
    if (album !== undefined) return { type: "album", id: album.id };
  }
  const fallbacks: ReadonlyArray<readonly [SearchType, { readonly id: string } | undefined]> = [
    ["track", input.tracks[0]],
    ["album", input.albums[0]],
    ["artist", input.artists[0]],
    ["tag", input.tags[0]],
  ];
  for (const [type, first] of fallbacks) {
    if (first !== undefined) return { type, id: first.id };
  }
  return null;
};

export const searchLibrary = Effect.fn("Library.search")(function* (input: {
  readonly q: string;
  readonly types: ReadonlyArray<SearchType>;
  readonly limit: number;
  readonly offset: number;
  readonly userId: string;
}) {
  const wanted = (type: SearchType): boolean =>
    input.types.length === 0 || input.types.includes(type);
  const empty = { items: [], total: 0, limit: input.limit, offset: input.offset };
  const page = { limit: input.limit, offset: input.offset };
  const split = splitSearchQuery(input.q);

  if (split.queryExpr.length === 0) {
    const tracks = wanted("track")
      ? yield* listTracks({
          q: input.q,
          albumId: undefined,
          artistId: undefined,
          tagId: undefined,
          sort: undefined,
          userId: input.userId,
          rank: true,
          ...page,
        })
      : empty;
    const albums = wanted("album")
      ? yield* listAlbums({
          q: input.q,
          artistId: undefined,
          year: undefined,
          releaseType: undefined,
          sort: undefined,
          rank: true,
          ...page,
        })
      : empty;
    const artists = wanted("artist")
      ? yield* listArtists({ q: input.q, sort: undefined, rank: true, ...page })
      : empty;
    const tags = wanted("tag")
      ? yield* listTags({
          facet: undefined,
          q: input.q,
          hidden: false,
          parentId: undefined,
          sort: undefined,
          ...page,
        })
      : empty;
    return {
      query: input.q,
      topResult: pickTopResult({
        query: input.q,
        tracks: tracks.items,
        albums: albums.items,
        artists: artists.items,
        tags: tags.items,
      }),
      tracks,
      albums,
      artists,
      tags,
    };
  }

  const compiled = yield* compileTrackFilter({
    query: split.queryExpr,
    userId: input.userId,
  }).pipe(
    Effect.map(Option.some),
    Effect.catchIf(
      (error) => error.code === "invalid_query",
      () => Effect.succeed(Option.none()),
    ),
  );

  if (Option.isNone(compiled)) {
    return {
      query: input.q,
      topResult: null,
      tracks: empty,
      albums: empty,
      artists: empty,
      tags: empty,
    };
  }

  const filter = compiled.value;
  const textQuery = split.text.length > 0 ? split.text : undefined;
  const tracks = wanted("track")
    ? yield* listTracks({
        q: textQuery,
        albumId: undefined,
        artistId: undefined,
        tagId: undefined,
        sort: filter.parsed.sort ?? undefined,
        userId: input.userId,
        rank: textQuery !== undefined,
        extraWhere: { clause: filter.clause, params: filter.params },
        ...page,
      })
    : empty;
  const albums = wanted("album")
    ? yield* listAlbums({
        q: textQuery,
        artistId: undefined,
        year: undefined,
        releaseType: undefined,
        sort: undefined,
        rank: textQuery !== undefined,
        extraWhere: {
          clause: `EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = al.id AND (${filter.clause}))`,
          params: filter.params,
        },
        ...page,
      })
    : empty;
  const artists = wanted("artist")
    ? yield* listArtists({
        q: textQuery,
        sort: undefined,
        rank: textQuery !== undefined,
        extraWhere: {
          clause: `EXISTS (SELECT 1 FROM track_artists ta JOIN tracks t ON t.id = ta.track_id LEFT JOIN albums al ON al.id = t.album_id WHERE ta.artist_id = a.id AND (${filter.clause}))`,
          params: filter.params,
        },
        ...page,
      })
    : empty;
  const tags =
    wanted("tag") && textQuery !== undefined
      ? yield* listTags({
          facet: undefined,
          q: textQuery,
          hidden: false,
          parentId: undefined,
          sort: undefined,
          ...page,
        })
      : empty;
  return {
    query: input.q,
    topResult: pickTopResult({
      query: split.text,
      tracks: tracks.items,
      albums: albums.items,
      artists: artists.items,
      tags: tags.items,
    }),
    tracks,
    albums,
    artists,
    tags,
  };
});
