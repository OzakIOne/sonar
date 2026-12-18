import { Effect } from "effect";
import { listTags } from "../repositories/tags.ts";
import { listAlbums, listTracks } from "./read.ts";
import { listArtists } from "./read-artists.ts";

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
  const artist = input.artists.find((candidate) => foldText(candidate.name) === needle);
  if (artist !== undefined) return { type: "artist", id: artist.id };
  const album = input.albums.find((candidate) => foldText(candidate.title) === needle);
  if (album !== undefined) return { type: "album", id: album.id };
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
});
