import { SonarApiError } from "@sonar/api-client";
import { Cause, Effect, Option, Schema } from "effect";
import { Query } from "sigil/query";
import { Route } from "sigil/router";
import { api } from "../lib/client.ts";
import * as contract from "./schemas.ts";

export class ApiFailure extends Schema.TaggedError<ApiFailure, { readonly brand: unique symbol }>()(
  "sonar/web/ApiFailure",
  {
    code: Schema.String,
    detail: Schema.String,
    status: Schema.Number,
  },
) {}

export const SonarApiErrorInstance = Schema.instanceOf(SonarApiError);

export const apiFailure = (error: unknown): ApiFailure =>
  Schema.is(SonarApiErrorInstance)(error)
    ? new ApiFailure({ code: error.code, detail: error.detail, status: error.status })
    : new ApiFailure({
        code: "unexpected",
        detail: error instanceof Error ? error.message : "Unexpected error",
        status: 0,
      });

export const fetchFailure = <Value>(task: () => Promise<Value>): Effect.Effect<Value, ApiFailure> =>
  Effect.tryPromise({ try: task, catch: apiFailure });

export const failureFromCause = (cause: Cause.Cause<ApiFailure>): Option.Option<ApiFailure> =>
  Cause.findErrorOption(cause);

export const isEndpointUnavailable = (cause: Cause.Cause<ApiFailure>): boolean => {
  const failure = Cause.findErrorOption(cause);
  return Option.isSome(failure) && (failure.value.status === 404 || failure.value.status === 501);
};

export const trackOrMissing = (trackId: string) =>
  fetchFailure(() => api.library.track(trackId)).pipe(
    Effect.map(Option.some),
    Effect.catchIf(
      (failure) => failure.status === 404,
      () => Effect.succeed(Option.none()),
    ),
  );

export const decodeFailure = (issue: ApiFailure | Schema.SchemaError): ApiFailure =>
  issue instanceof ApiFailure
    ? issue
    : new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 });

export const decodeInto = <Decoded extends Schema.Top>(schema: Decoded) => {
  const decode = Schema.decodeUnknownEffect(schema);
  return <Input>(
    value: Input,
  ): Effect.Effect<Decoded["Type"], ApiFailure, Decoded["DecodingServices"]> =>
    decode(value).pipe(Effect.mapError(decodeFailure));
};

const fetchDecoded =
  <Value, Decoded extends Schema.Top>(load: () => Promise<Value>, schema: Decoded) =>
  (): Effect.Effect<Decoded["Type"], ApiFailure, Decoded["DecodingServices"]> =>
    fetchFailure(load).pipe(Effect.flatMap(decodeInto(schema)));

const fetchDecodedAt =
  <Args, Value, Decoded extends Schema.Top>(
    load: (args: Args) => Promise<Value>,
    schema: Decoded,
  ) =>
  (args: Args): Effect.Effect<Decoded["Type"], ApiFailure, Decoded["DecodingServices"]> =>
    fetchFailure(() => load(args)).pipe(Effect.flatMap(decodeInto(schema)));

export const sonarKeys = Route.keys<{
  library: void;
  albums: void;
  artists: void;
  playlists: void;
  playlist: string;
  tags: void;
  auth: void;
  scrobbles: void;
  imports: void;
  plugins: void;
  rooms: void;
  blends: void;
  videos: void;
  ytdlp: void;
  streamrip: void;
  federation: void;
  annotations: void;
  integrations: void;
}>();

const EmptyArg = Schema.Struct({});

export const LibraryStatsQuery = Query.make({
  name: "sonar/LibraryStats",
  arg: EmptyArg,
  lookup: fetchDecoded(() => api.library.stats(), contract.LibraryStats),
  keys: () => [sonarKeys("library")],
  staleTime: 30_000,
});

export const RecentAlbumsQuery = Query.make({
  name: "sonar/RecentAlbums",
  arg: EmptyArg,
  lookup: fetchDecoded(
    () => api.library.albums({ limit: 12, sort: "-addedAt" }),
    contract.AlbumList,
  ),
  keys: () => [sonarKeys("albums")],
  staleTime: 30_000,
});

export const NamedArtistsQuery = Query.make({
  name: "sonar/NamedArtists",
  arg: EmptyArg,
  lookup: fetchDecoded(() => api.library.artists({ limit: 12, sort: "name" }), contract.ArtistList),
  keys: () => [sonarKeys("artists")],
  staleTime: 30_000,
});

export const RecentPlaylistsQuery = Query.make({
  name: "sonar/RecentPlaylists",
  arg: EmptyArg,
  lookup: fetchDecoded(
    () => api.playlists.list({ limit: 10, sort: "-updatedAt" }),
    contract.PlaylistList,
  ),
  keys: () => [sonarKeys("playlists")],
  staleTime: 30_000,
});

export const FacetTagsQuery = Query.make({
  name: "sonar/FacetTags",
  arg: EmptyArg,
  lookup: fetchDecoded(() => api.tags.list({ limit: 200, sort: "facet" }), contract.TagList),
  keys: () => [sonarKeys("tags")],
  staleTime: 30_000,
});

export const LatestTracksQuery = Query.make({
  name: "sonar/LatestTracks",
  arg: EmptyArg,
  lookup: fetchDecoded(
    () => api.library.tracks({ limit: 8, sort: "-addedAt" }),
    contract.TrackList,
  ),
  keys: () => [sonarKeys("library")],
  staleTime: 30_000,
});

export const TracksForTagQuery = Query.make({
  name: "sonar/TracksForTag",
  arg: Schema.Struct({ tagId: Schema.String }),
  lookup: fetchDecodedAt(
    (args: { readonly tagId: string }) => api.library.tracks({ tagId: args.tagId, limit: 10 }),
    contract.TrackList,
  ),
  keys: () => [sonarKeys("library"), sonarKeys("tags")],
  staleTime: 30_000,
});

export const AuthStatusQuery = Query.make({
  name: "sonar/AuthStatus",
  arg: EmptyArg,
  lookup: fetchDecoded(() => api.auth.status(), contract.AuthStatus),
  keys: () => [sonarKeys("auth")],
  staleTime: 0,
});

export const ScrobblingSettingsQuery = Query.make({
  name: "sonar/ScrobblingSettings",
  arg: EmptyArg,
  lookup: fetchDecoded(() => api.scrobbles.settings(), contract.ScrobblingStatus),
  keys: () => [sonarKeys("scrobbles")],
  staleTime: 0,
});

export const ImportReportsQuery = Query.make({
  name: "sonar/ImportReports",
  arg: EmptyArg,
  lookup: fetchDecoded(() => api.importApi.list({ limit: 20 }), contract.ImportList),
  keys: () => [sonarKeys("imports")],
  staleTime: 0,
});

export const PluginListQuery = Query.make({
  name: "sonar/PluginList",
  arg: EmptyArg,
  lookup: fetchDecoded(() => api.plugins.list(), contract.PluginList),
  keys: () => [sonarKeys("plugins")],
  staleTime: 0,
});
