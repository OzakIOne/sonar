import { Clock, Effect, Ref, Schema, Semaphore } from "effect";
import {
  fetchJson,
  wants,
  type RemoteAlbumHit,
  type RemoteArtistHit,
  type RemoteSearchInput,
  type RemoteTrackHit,
  type SearchProvider,
} from "./provider.ts";

const COVER_ART_URL = "https://coverartarchive.org/release-group";

const ArtistCredit = Schema.optional(
  Schema.Array(
    Schema.Struct({
      name: Schema.optional(Schema.String),
      artist: Schema.Struct({ name: Schema.String }),
    }),
  ),
);

const RecordingPage = Schema.Struct({
  recordings: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      length: Schema.optional(Schema.NullOr(Schema.Number)),
      "artist-credit": ArtistCredit,
      isrcs: Schema.optional(Schema.Array(Schema.String)),
      releases: Schema.optional(
        Schema.Array(
          Schema.Struct({
            title: Schema.String,
            "release-group": Schema.optional(Schema.Struct({ id: Schema.String })),
          }),
        ),
      ),
    }),
  ),
});

const ReleaseGroupPage = Schema.Struct({
  "release-groups": Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      "primary-type": Schema.optional(Schema.NullOr(Schema.String)),
      "first-release-date": Schema.optional(Schema.String),
      "artist-credit": ArtistCredit,
    }),
  ),
});

const ArtistPage = Schema.Struct({
  artists: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      disambiguation: Schema.optional(Schema.String),
    }),
  ),
});

const creditNames = (
  credit:
    | ReadonlyArray<{
        readonly name?: string | undefined;
        readonly artist: { readonly name: string };
      }>
    | undefined,
): ReadonlyArray<string> => (credit ?? []).map((entry) => entry.name ?? entry.artist.name);

const yearOf = (date: string | undefined): number | null => {
  const year = Number(date?.slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : null;
};

const escapeLucene = (text: string): string => text.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, "\\$&");

export const musicbrainzProvider = (input: {
  readonly apiUrl: string;
  readonly userAgent: string;
  readonly intervalMs: number;
}): Effect.Effect<SearchProvider> =>
  Effect.gen(function* () {
    const lock = yield* Semaphore.make(1);
    const lastCallAt = yield* Ref.make(Number.NEGATIVE_INFINITY);
    const siteUrl = new URL(input.apiUrl).origin;

    const spaced = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const wait = (yield* Ref.get(lastCallAt)) + input.intervalMs - now;
        if (wait > 0) yield* Effect.sleep(wait);
        return yield* effect.pipe(
          Effect.ensuring(Effect.flatMap(Clock.currentTimeMillis, (at) => Ref.set(lastCallAt, at))),
        );
      }).pipe(Semaphore.withPermit(lock));

    const endpoint = <S extends Schema.Top>(request: {
      readonly entity: string;
      readonly search: RemoteSearchInput;
      readonly schema: S;
    }) =>
      spaced(
        fetchJson({
          label: "MusicBrainz",
          url: `${input.apiUrl}/${request.entity}?${new URLSearchParams({
            query: escapeLucene(request.search.query),
            limit: String(request.search.limit),
            fmt: "json",
          }).toString()}`,
          headers: { "user-agent": input.userAgent },
          schema: request.schema,
          throttleRetry: { times: 2, delayMs: Math.max(input.intervalMs, 1) * 2 },
        }),
      );

    const tracks = (search: RemoteSearchInput) =>
      endpoint({ entity: "recording", search, schema: RecordingPage }).pipe(
        Effect.map((result) =>
          result.recordings.map((item): RemoteTrackHit => {
            const release = item.releases?.[0];
            const releaseGroupId = release?.["release-group"]?.id;
            return {
              provider: "musicbrainz",
              providerId: item.id,
              title: item.title,
              artists: creditNames(item["artist-credit"]),
              album: release?.title ?? null,
              durationMs: item.length ?? null,
              isrc: item.isrcs?.[0] ?? null,
              url: `${siteUrl}/recording/${item.id}`,
              coverUrl:
                releaseGroupId === undefined
                  ? null
                  : `${COVER_ART_URL}/${releaseGroupId}/front-250`,
            };
          }),
        ),
      );

    const albums = (search: RemoteSearchInput) =>
      endpoint({ entity: "release-group", search, schema: ReleaseGroupPage }).pipe(
        Effect.map((result) =>
          result["release-groups"].map((item): RemoteAlbumHit => ({
            provider: "musicbrainz",
            providerId: item.id,
            title: item.title,
            artists: creditNames(item["artist-credit"]),
            year: yearOf(item["first-release-date"]),
            releaseType: item["primary-type"]?.toLowerCase() ?? null,
            trackCount: null,
            url: `${siteUrl}/release-group/${item.id}`,
            coverUrl: `${COVER_ART_URL}/${item.id}/front-250`,
          })),
        ),
      );

    const artists = (search: RemoteSearchInput) =>
      endpoint({ entity: "artist", search, schema: ArtistPage }).pipe(
        Effect.map((result) =>
          result.artists.map((item): RemoteArtistHit => ({
            provider: "musicbrainz",
            providerId: item.id,
            name: item.name,
            disambiguation:
              item.disambiguation === undefined || item.disambiguation.length === 0
                ? null
                : item.disambiguation,
            url: `${siteUrl}/artist/${item.id}`,
            imageUrl: null,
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
  });
