import { Effect, Schema } from "effect";
import {
  fetchJson,
  wants,
  type RemoteAlbumHit,
  type RemoteArtistHit,
  type RemoteSearchInput,
  type RemoteTrackHit,
  type SearchProvider,
} from "./provider.ts";

const ArtistRef = Schema.Struct({ name: Schema.String });

const page = <S extends Schema.Top>(item: S) => Schema.Struct({ data: Schema.Array(item) });

const TrackPage = page(
  Schema.Struct({
    id: Schema.Number,
    title: Schema.String,
    link: Schema.String,
    duration: Schema.optional(Schema.Number),
    artist: ArtistRef,
    album: Schema.optional(
      Schema.Struct({ title: Schema.String, cover_medium: Schema.optional(Schema.String) }),
    ),
  }),
);

const AlbumPage = page(
  Schema.Struct({
    id: Schema.Number,
    title: Schema.String,
    link: Schema.String,
    cover_medium: Schema.optional(Schema.String),
    nb_tracks: Schema.optional(Schema.Number),
    record_type: Schema.optional(Schema.String),
    artist: ArtistRef,
  }),
);

const ArtistPage = page(
  Schema.Struct({
    id: Schema.Number,
    name: Schema.String,
    link: Schema.String,
    picture_medium: Schema.optional(Schema.String),
  }),
);

export const deezerProvider = (input: { readonly apiUrl: string }): SearchProvider => {
  const endpoint = <S extends Schema.Top>(request: {
    readonly kind: string;
    readonly search: RemoteSearchInput;
    readonly schema: S;
  }) =>
    fetchJson({
      label: "Deezer",
      url: `${input.apiUrl}/search/${request.kind}?${new URLSearchParams({
        q: request.search.query,
        limit: String(request.search.limit),
      }).toString()}`,
      headers: {},
      schema: request.schema,
    });

  const tracks = (search: RemoteSearchInput) =>
    endpoint({ kind: "track", search, schema: TrackPage }).pipe(
      Effect.map((result) =>
        result.data.map((item): RemoteTrackHit => ({
          provider: "deezer",
          providerId: String(item.id),
          title: item.title,
          artists: [item.artist.name],
          album: item.album?.title ?? null,
          durationMs: item.duration === undefined ? null : item.duration * 1000,
          isrc: null,
          url: item.link,
          coverUrl: item.album?.cover_medium ?? null,
        })),
      ),
    );

  const albums = (search: RemoteSearchInput) =>
    endpoint({ kind: "album", search, schema: AlbumPage }).pipe(
      Effect.map((result) =>
        result.data.map((item): RemoteAlbumHit => ({
          provider: "deezer",
          providerId: String(item.id),
          title: item.title,
          artists: [item.artist.name],
          year: null,
          releaseType: item.record_type ?? null,
          trackCount: item.nb_tracks ?? null,
          url: item.link,
          coverUrl: item.cover_medium ?? null,
        })),
      ),
    );

  const artists = (search: RemoteSearchInput) =>
    endpoint({ kind: "artist", search, schema: ArtistPage }).pipe(
      Effect.map((result) =>
        result.data.map((item): RemoteArtistHit => ({
          provider: "deezer",
          providerId: String(item.id),
          name: item.name,
          disambiguation: null,
          url: item.link,
          imageUrl: item.picture_medium ?? null,
        })),
      ),
    );

  return {
    search: (search) =>
      Effect.all(
        {
          tracks: wants({ types: search.types, type: "track" })
            ? tracks(search)
            : Effect.succeed([]),
          albums: wants({ types: search.types, type: "album" })
            ? albums(search)
            : Effect.succeed([]),
          artists: wants({ types: search.types, type: "artist" })
            ? artists(search)
            : Effect.succeed([]),
        },
        { concurrency: "unbounded" },
      ),
  };
};
