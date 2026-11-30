import { Query } from "@effect/ui";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Schema } from "effect";
import { api } from "../lib/client.ts";
import * as contract from "./schemas.ts";

export class ApiFailure extends Schema.TaggedError<ApiFailure>()("sonar/web/ApiFailure", {
  code: Schema.String,
  detail: Schema.String,
  status: Schema.Number,
}) {}

export const fetchFailure = <Value>(task: () => Promise<Value>): Effect.Effect<Value, ApiFailure> =>
  Effect.tryPromise({ try: task, catch: apiFailure });

export const apiFailure = (error: unknown): ApiFailure =>
  error instanceof SonarApiError
    ? new ApiFailure({ code: error.code, detail: error.detail, status: error.status })
    : new ApiFailure({
        code: "unexpected",
        detail: error instanceof Error ? error.message : "Erreur inattendue",
        status: 0,
      });

const decodeListeningSummary = Schema.decodeUnknownEffect(contract.ListeningSummary);

const decodeFailure = (issue: { readonly message: string }): ApiFailure =>
  new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 });

const decodeInto =
  <Decoded extends Schema.Top>(schema: Decoded) =>
  (value: unknown): Effect.Effect<Decoded["Type"], ApiFailure, Decoded["DecodingServices"]> =>
    Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(decodeFailure));

const fetchDecoded =
  <Decoded extends Schema.Top>(load: () => Promise<unknown>, schema: Decoded) =>
  (): Effect.Effect<Decoded["Type"], ApiFailure, Decoded["DecodingServices"]> =>
    fetchFailure(load).pipe(Effect.flatMap(decodeInto(schema)));

const fetchDecodedAt =
  <Args, Decoded extends Schema.Top>(load: (args: Args) => Promise<unknown>, schema: Decoded) =>
  (args: Args): Effect.Effect<Decoded["Type"], ApiFailure, Decoded["DecodingServices"]> =>
    fetchFailure(() => load(args)).pipe(Effect.flatMap(decodeInto(schema)));

export class LibraryStats extends Query.Service<LibraryStats>()("sonar/LibraryStats", {
  args: {},
  success: contract.LibraryStats,
  error: ApiFailure,
  staleTime: "30 seconds",
  persist: true,
}) {
  static readonly layer = this.toLayer(
    fetchDecoded(() => api.library.stats(), contract.LibraryStats),
  );
}

export class RecentAlbums extends Query.Service<RecentAlbums>()("sonar/RecentAlbums", {
  args: {},
  success: contract.AlbumList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    fetchDecoded(() => api.library.albums({ limit: 12, sort: "-addedAt" }), contract.AlbumList),
  );
}

export class NamedArtists extends Query.Service<NamedArtists>()("sonar/NamedArtists", {
  args: {},
  success: contract.ArtistList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    fetchDecoded(() => api.library.artists({ limit: 12, sort: "name" }), contract.ArtistList),
  );
}

export class RecentPlaylists extends Query.Service<RecentPlaylists>()("sonar/RecentPlaylists", {
  args: {},
  success: contract.PlaylistList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    fetchDecoded(
      () => api.playlists.list({ limit: 10, sort: "-updatedAt" }),
      contract.PlaylistList,
    ),
  );
}

export class FacetTags extends Query.Service<FacetTags>()("sonar/FacetTags", {
  args: {},
  success: contract.TagList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    fetchDecoded(() => api.tags.list({ limit: 200, sort: "facet" }), contract.TagList),
  );
}

export class RecentPlays extends Query.Service<RecentPlays>()("sonar/RecentPlays", {
  args: {},
  success: contract.PlayList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    fetchDecoded(() => api.scrobbles.list({ limit: 40 }), contract.PlayList),
  );
}

export class LatestTracks extends Query.Service<LatestTracks>()("sonar/LatestTracks", {
  args: {},
  success: contract.TrackList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    fetchDecoded(() => api.library.tracks({ limit: 8, sort: "-addedAt" }), contract.TrackList),
  );
}

export class TrackById extends Query.Service<TrackById>()("sonar/TrackById", {
  args: { id: Schema.String },
  success: contract.Track,
  error: ApiFailure,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    fetchDecodedAt((args: { readonly id: string }) => api.library.track(args.id), contract.Track),
  );
}

export class TracksForTag extends Query.Service<TracksForTag>()("sonar/TracksForTag", {
  args: { tagId: Schema.String },
  success: contract.TrackList,
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    fetchDecodedAt(
      (args: { readonly tagId: string }) => api.library.tracks({ tagId: args.tagId, limit: 10 }),
      contract.TrackList,
    ),
  );
}

export class AuthStatusQuery extends Query.Service<AuthStatusQuery>()("sonar/AuthStatus", {
  args: {},
  success: contract.AuthStatus,
  error: ApiFailure,
  staleTime: "0 millis",
}) {
  static readonly layer = this.toLayer(fetchDecoded(() => api.auth.status(), contract.AuthStatus));
}

export class ScrobblingSettings extends Query.Service<ScrobblingSettings>()(
  "sonar/ScrobblingSettings",
  {
    args: {},
    success: contract.ScrobblingStatus,
    error: ApiFailure,
    staleTime: "0 millis",
  },
) {
  static readonly layer = this.toLayer(
    fetchDecoded(() => api.scrobbles.settings(), contract.ScrobblingStatus),
  );
}

const isRunningImport = (status: string | undefined): boolean =>
  status !== undefined && status !== "succeeded" && status !== "failed";

export class ImportReports extends Query.Service<ImportReports>()("sonar/ImportReports", {
  args: {},
  success: contract.ImportList,
  error: ApiFailure,
  staleTime: "0 millis",
  refetchInterval: (result) =>
    result._tag === "Success" && result.value.items.some((item) => isRunningImport(item.status))
      ? "300 millis"
      : undefined,
  persist: true,
}) {
  static readonly layer = this.toLayer(
    fetchDecoded(() => api.importApi.list({ limit: 20 }), contract.ImportList),
  );
}

export class ImportReportById extends Query.Service<ImportReportById>()("sonar/ImportReportById", {
  args: { id: Schema.String },
  success: contract.ImportReport,
  error: ApiFailure,
  staleTime: "0 millis",
}) {
  static readonly layer = this.toLayer(
    fetchDecodedAt(
      (args: { readonly id: string }) => api.importApi.get(args.id),
      contract.ImportReport,
    ),
  );
}

export class PluginListQuery extends Query.Service<PluginListQuery>()("sonar/PluginList", {
  args: {},
  success: contract.PluginList,
  error: ApiFailure,
  staleTime: "0 millis",
}) {
  static readonly layer = this.toLayer(fetchDecoded(() => api.plugins.list(), contract.PluginList));
}

export class ListeningSummaryQuery extends Query.Service<ListeningSummaryQuery>()(
  "sonar/ListeningSummary",
  {
    args: {},
    success: contract.ListeningSummary,
    error: ApiFailure,
    staleTime: "0 millis",
  },
) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.plugins.action("listening-stats", "summary")).pipe(
      Effect.flatMap((response) => decodeListeningSummary(response.result)),
      Effect.mapError(decodeFailure),
    ),
  );
}

export const homeLayer = Layer.mergeAll(
  LibraryStats.layer,
  RecentAlbums.layer,
  NamedArtists.layer,
  RecentPlaylists.layer,
  FacetTags.layer,
  RecentPlays.layer,
  LatestTracks.layer,
  TrackById.layer,
  TracksForTag.layer,
);

export const loginLayer = Layer.mergeAll(AuthStatusQuery.layer);
export const settingsLayer = Layer.mergeAll(ScrobblingSettings.layer);
export const importsLayer = Layer.mergeAll(ImportReports.layer);
export const pluginsLayer = Layer.mergeAll(PluginListQuery.layer);
