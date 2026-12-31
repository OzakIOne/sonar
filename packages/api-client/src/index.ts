import { Option, Schema } from "effect";
import type { EndpointByMethod } from "./generated.types.js";
import * as ApiSchemas from "./schemas.ts";

export type User = typeof ApiSchemas.User.Type;
export type Track = typeof ApiSchemas.Track.Type;
export type Video = typeof ApiSchemas.Video.Type;
export type VideoList = typeof ApiSchemas.VideoList.Type;
export type Album = typeof ApiSchemas.Album.Type;
export type AlbumDetail = typeof ApiSchemas.AlbumDetail.Type;
export type Artist = typeof ApiSchemas.Artist.Type;
export type Tag = typeof ApiSchemas.Tag.Type;
export type TagGraph = typeof ApiSchemas.TagGraph.Type;
export type TagGraphNode = typeof ApiSchemas.TagGraphNode.Type;
export type TagParentEdge = typeof ApiSchemas.TagParentEdge.Type;
export type TagCooccurrenceEdge = typeof ApiSchemas.TagCooccurrenceEdge.Type;
export type Facet = typeof ApiSchemas.Facet.Type;
export type AssertionView = typeof ApiSchemas.AssertionView.Type;
export type Playlist = typeof ApiSchemas.Playlist.Type;
export type PlaylistItemDetail = typeof ApiSchemas.PlaylistItemDetail.Type;
export type Problem = typeof ApiSchemas.Problem.Type;
export type QueryResult = typeof ApiSchemas.QueryResult.Type;
export type SearchResponse = typeof ApiSchemas.SearchResponse.Type;
export type Play = typeof ApiSchemas.Play.Type;
export type ScrobblingStatus = typeof ApiSchemas.ScrobblingStatus.Type;
export type AppearanceSettings = typeof ApiSchemas.AppearanceSettings.Type;
export type SubsonicSettings = typeof ApiSchemas.SubsonicSettings.Type;
export type IntegrationsStatus = typeof ApiSchemas.IntegrationsStatus.Type;
export type LibraryPaths = typeof ApiSchemas.LibraryPaths.Type;
export type Federation = typeof ApiSchemas.Federation.Type;
export type FederationPeer = typeof ApiSchemas.FederationPeer.Type;
export type FederationGrantCreated = typeof ApiSchemas.FederationGrantCreated.Type;
export type SubsonicPassword = typeof ApiSchemas.SubsonicPassword.Type;
export type DiscoverResult = typeof ApiSchemas.DiscoverResult.Type;
export type AcquisitionRequest = typeof ApiSchemas.AcquisitionRequest.Type;
export type AcquisitionCreateResult = typeof ApiSchemas.AcquisitionCreateResponse.Type;
export type ImportReport = typeof ApiSchemas.ImportReport.Type;
export type Job = typeof ApiSchemas.Job.Type;
export type TrackList = typeof ApiSchemas.TrackList.Type;
export type AlbumList = typeof ApiSchemas.AlbumList.Type;
export type ArtistList = typeof ApiSchemas.ArtistList.Type;
export type ArtistOverview = typeof ApiSchemas.ArtistOverview.Type;
export type Annotation = typeof ApiSchemas.Annotation.Type;
export type AnnotationTargetType = typeof ApiSchemas.AnnotationTargetType.Type;
export type AnnotationChange = typeof ApiSchemas.AnnotationChange.Type;
export type ArtistFollow = typeof ApiSchemas.ArtistFollow.Type;
export type FollowedReleases = typeof ApiSchemas.FollowedReleases.Type;
export type PlaylistList = typeof ApiSchemas.PlaylistList.Type;
export type PlaylistFolder = typeof ApiSchemas.PlaylistFolder.Type;
export type PlaylistFolderList = typeof ApiSchemas.PlaylistFolderList.Type;
export type TagList = typeof ApiSchemas.TagList.Type;
export type Me = typeof ApiSchemas.Me.Type;
export type SavedView = typeof ApiSchemas.SavedView.Type;
export type PluginInfo = typeof ApiSchemas.PluginInfo.Type;
export type PluginTheme = typeof ApiSchemas.PluginTheme.Type;
export type PluginUi = typeof ApiSchemas.PluginUi.Type;
export type PluginUiSlot = typeof ApiSchemas.PluginUiSlot.Type;
export type PluginActionResult = typeof ApiSchemas.PluginActionResult.Type;
export type PlaylistResolveResult = typeof ApiSchemas.PlaylistResolveResult.Type;
export type FacetName = typeof ApiSchemas.FacetName.Type;
export type AcquisitionProvider = typeof ApiSchemas.AcquisitionProvider.Type;
export type CoverKind = typeof ApiSchemas.CoverKind.Type;
export type LibraryExport = typeof ApiSchemas.LibraryExport.Type;

export type TagListDto = typeof ApiSchemas.TagList.Type;
export type PluginListDto = typeof ApiSchemas.PluginList.Type;
export type PlaylistItemsList = typeof ApiSchemas.PlaylistItemList.Type;
export type AssertionList = typeof ApiSchemas.AssertionViewList.Type;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class SonarApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  readonly problem: Schema.Json;

  constructor(input: { status: number; code: string; detail: string; problem: Schema.Json }) {
    super(input.detail);
    this.name = "SonarApiError";
    this.status = input.status;
    this.code = input.code;
    this.detail = input.detail;
    this.problem = input.problem;
  }
}

export interface ClientOptions {
  readonly baseUrl: string;
  readonly fetch?: FetchLike;
  readonly credentials?: "omit" | "same-origin" | "include";
  readonly csrfCookieName?: string;
  readonly token?: string | undefined;
}

type DeepReadonly<Value> =
  Value extends ReadonlyArray<infer Item>
    ? ReadonlyArray<DeepReadonly<Item>>
    : Value extends object
      ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
      : Value;

type QueryOf<Path extends keyof EndpointByMethod["get"]> = EndpointByMethod["get"][Path] extends {
  parameters: { query?: infer Parameters };
}
  ? { readonly [Key in keyof Parameters]: DeepReadonly<Parameters[Key]> | undefined }
  : never;

type BodyOf<
  Method extends "post" | "put" | "patch",
  Path extends keyof EndpointByMethod[Method],
> = EndpointByMethod[Method][Path] extends { parameters: { body: infer Body } }
  ? DeepReadonly<Body>
  : never;

type Query = Readonly<
  Record<string, string | number | boolean | ReadonlyArray<string> | undefined | null>
>;

const queryString = (query: Query | undefined): string => {
  if (query === undefined) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const entry of value) params.append(key, entry);
      continue;
    }
    params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized.length === 0 ? "" : `?${serialized}`;
};

const GlobalWithDocumentCookie = Schema.Struct({
  document: Schema.Struct({ cookie: Schema.String }),
});
const decodeGlobalCookie = Schema.decodeUnknownOption(GlobalWithDocumentCookie);
const decodeProblem = Schema.decodeUnknownOption(ApiSchemas.ProblemSnippet);
const decodeCsrf = Schema.decodeUnknownOption(ApiSchemas.CsrfEnvelope);
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
const decodeJsonSync = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const readCookie = (name: string): string | undefined => {
  const parsed = decodeGlobalCookie(globalThis);
  if (Option.isNone(parsed)) return undefined;
  const prefix = `${name}=`;
  for (const part of parsed.value.document.cookie.split(";")) {
    const value = part.trim();
    if (value.startsWith(prefix)) return decodeURIComponent(value.slice(prefix.length));
  }
  return undefined;
};

const asProblem = (value: Schema.Json): { readonly code: string; readonly detail: string } => {
  const parsed = decodeProblem(value);
  if (Option.isSome(parsed)) {
    return {
      code: parsed.value.code,
      detail: parsed.value.detail ?? parsed.value.code,
    };
  }
  return { code: "http_error", detail: "Request failed" };
};

const segment = (value: string): string => encodeURIComponent(value);

export const createClient = (options: ClientOptions) => {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const authorization: Readonly<Record<string, string>> =
    options.token === undefined ? {} : { authorization: `Bearer ${options.token}` };
  const credentials = options.token === undefined ? (options.credentials ?? "include") : "omit";
  const csrfCookie = options.csrfCookieName ?? "sonar_csrf";
  let csrfToken: string | undefined;

  const captureCsrf = (payload: Schema.Json): void => {
    const parsed = decodeCsrf(payload);
    if (Option.isSome(parsed)) csrfToken = parsed.value.csrfToken;
  };

  const send = async (input: {
    readonly method: string;
    readonly path: string;
    readonly query?: Query | undefined;
    readonly body?: object | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
    readonly signal?: AbortSignal | undefined;
  }): Promise<Response> => {
    const headers: Record<string, string> = { ...input.headers, ...authorization };
    if (input.body !== undefined) headers["content-type"] = "application/json";
    if (options.token === undefined && input.method !== "GET" && input.method !== "HEAD") {
      const token = csrfToken ?? readCookie(csrfCookie);
      if (token !== undefined) headers["x-sonar-csrf"] = token;
    }
    const init: RequestInit = { method: input.method, headers, credentials };
    if (input.signal !== undefined) init.signal = input.signal;
    if (input.body !== undefined) init.body = JSON.stringify(input.body);
    return fetchImpl(`${baseUrl}${input.path}${queryString(input.query)}`, init);
  };

  const failFromResponse = async (response: Response): Promise<never> => {
    const text = await response.text();
    const parsed = text.length > 0 ? decodeJson(text) : Option.none();
    const payload = Option.isSome(parsed) ? parsed.value : null;
    const problem = asProblem(payload);
    throw new SonarApiError({
      status: response.status,
      code: problem.code,
      detail: problem.detail,
      problem: payload,
    });
  };

  const requestVoid = async (input: {
    readonly method: string;
    readonly path: string;
    readonly query?: Query | undefined;
    readonly body?: object | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
  }): Promise<void> => {
    const response = await send(input);
    if (!response.ok) return failFromResponse(response);
  };

  const decoderCache = new WeakMap<
    Schema.Decoder<unknown, never>,
    ReturnType<typeof Schema.decodeUnknownSync<Schema.Decoder<unknown, never>>>
  >();

  const decodeWith = <S extends Schema.Decoder<unknown, never>>(
    schema: S,
    value: Schema.Json,
  ): S["Type"] => {
    const existing = decoderCache.get(schema);
    if (existing !== undefined) return existing(value);
    const compiled = Schema.decodeUnknownSync(schema);
    decoderCache.set(schema, compiled);
    return compiled(value);
  };

  const requestJson = async <S extends Schema.Decoder<unknown, never>>(
    schema: S,
    input: {
      readonly method: string;
      readonly path: string;
      readonly query?: Query | undefined;
      readonly body?: object | undefined;
      readonly headers?: Readonly<Record<string, string>> | undefined;
      readonly signal?: AbortSignal | undefined;
    },
  ): Promise<S["Type"]> => {
    const response = await send(input);
    if (!response.ok) return failFromResponse(response);
    let parsed: Schema.Json;
    try {
      parsed = decodeJsonSync(await response.text());
    } catch {
      throw new SonarApiError({
        status: response.status,
        code: "invalid_json",
        detail: "Response body is not valid JSON",
        problem: null,
      });
    }
    if (input.path.startsWith("/api/v1/auth/")) captureCsrf(parsed);
    try {
      return decodeWith(schema, parsed);
    } catch (error) {
      throw new SonarApiError({
        status: response.status,
        code: "invalid_response",
        detail: error instanceof Error ? error.message : "Response does not match contract",
        problem: parsed,
      });
    }
  };

  const auth = {
    status: () =>
      requestJson(ApiSchemas.AuthStatus, { method: "GET", path: "/api/v1/auth/status" }),
    setup: (body: BodyOf<"post", "/api/v1/auth/setup">) =>
      requestJson(ApiSchemas.Me, { method: "POST", path: "/api/v1/auth/setup", body }),
    login: (body: BodyOf<"post", "/api/v1/auth/login">) =>
      requestJson(ApiSchemas.Me, { method: "POST", path: "/api/v1/auth/login", body }),
    logout: async () => {
      await requestVoid({ method: "POST", path: "/api/v1/auth/logout" });
      csrfToken = undefined;
    },
    me: () => requestJson(ApiSchemas.Me, { method: "GET", path: "/api/v1/auth/me" }),
    updateMe: (body: BodyOf<"patch", "/api/v1/auth/me">) =>
      requestJson(ApiSchemas.Me, { method: "PATCH", path: "/api/v1/auth/me", body }),
    get csrf() {
      return csrfToken;
    },
    clearCsrf: () => {
      csrfToken = undefined;
    },
  };

  const users = {
    list: (query?: QueryOf<"/api/v1/users">) =>
      requestJson(ApiSchemas.UserList, { method: "GET", path: "/api/v1/users", query }),
    create: (body: BodyOf<"post", "/api/v1/users">) =>
      requestJson(ApiSchemas.User, { method: "POST", path: "/api/v1/users", body }),
    update: (userId: string, body: BodyOf<"patch", "/api/v1/users/{userId}">) =>
      requestJson(ApiSchemas.User, {
        method: "PATCH",
        path: `/api/v1/users/${segment(userId)}`,
        body,
      }),
    remove: (userId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/users/${segment(userId)}` }),
  };

  const library = {
    tracks: (query?: QueryOf<"/api/v1/tracks">) =>
      requestJson(ApiSchemas.TrackList, { method: "GET", path: "/api/v1/tracks", query }),
    videos: (query?: QueryOf<"/api/v1/videos">) =>
      requestJson(ApiSchemas.VideoList, { method: "GET", path: "/api/v1/videos", query }),
    track: (trackId: string, signal?: AbortSignal) =>
      requestJson(ApiSchemas.Track, {
        method: "GET",
        path: `/api/v1/tracks/${segment(trackId)}`,
        signal,
      }),
    similarTracks: (trackId: string, query?: QueryOf<"/api/v1/tracks/{trackId}/similar">) =>
      requestJson(ApiSchemas.TrackList, {
        method: "GET",
        path: `/api/v1/tracks/${segment(trackId)}/similar`,
        query,
      }),
    lyrics: (trackId: string) =>
      requestJson(ApiSchemas.TrackLyrics, {
        method: "GET",
        path: `/api/v1/tracks/${segment(trackId)}/lyrics`,
      }),
    shares: {
      list: () => requestJson(ApiSchemas.ShareLinkList, { method: "GET", path: "/api/v1/shares" }),
      create: (body: BodyOf<"post", "/api/v1/shares">) =>
        requestJson(ApiSchemas.ShareLink, { method: "POST", path: "/api/v1/shares", body }),
      remove: (shareId: string) =>
        requestVoid({ method: "DELETE", path: `/api/v1/shares/${segment(shareId)}` }),
      resolvePublic: (token: string) =>
        requestJson(ApiSchemas.PublicShare, {
          method: "GET",
          path: `/api/v1/public/shares/${segment(token)}`,
        }),
    },
    playback: {
      registerPlayer: (body: BodyOf<"post", "/api/v1/playback/players">) =>
        requestJson(ApiSchemas.PlaybackPlayerRegistration, {
          method: "POST",
          path: "/api/v1/playback/players",
          body,
        }),
      listPlayers: (proof: string) =>
        requestJson(ApiSchemas.PlaybackPlayerList, {
          method: "GET",
          path: "/api/v1/playback/players",
          headers: { "x-sonar-playback-player": proof },
        }),
      updatePresence: (input: {
        readonly proof: string;
        readonly body: BodyOf<"put", "/api/v1/playback/presence">;
      }) =>
        requestVoid({
          method: "PUT",
          path: "/api/v1/playback/presence",
          body: input.body,
          headers: { "x-sonar-playback-player": input.proof },
        }),
      startTransfer: (input: {
        readonly proof: string;
        readonly body: BodyOf<"post", "/api/v1/playback/transfers">;
      }) =>
        requestJson(ApiSchemas.PlaybackTransfer, {
          method: "POST",
          path: "/api/v1/playback/transfers",
          body: input.body,
          headers: { "x-sonar-playback-player": input.proof },
        }),
      listOffers: (proof: string, query?: QueryOf<"/api/v1/playback/offers">) =>
        requestJson(ApiSchemas.PlaybackOfferList, {
          method: "GET",
          path: "/api/v1/playback/offers",
          query,
          headers: { "x-sonar-playback-player": proof },
        }),
      createOffer: (proof: string) =>
        requestJson(ApiSchemas.PlaybackOffered, {
          method: "POST",
          path: "/api/v1/playback/offers",
          headers: { "x-sonar-playback-player": proof },
        }),
      getOffer: (proof: string, offerId: string) =>
        requestJson(ApiSchemas.PlaybackHandoff, {
          method: "GET",
          path: `/api/v1/playback/offers/${segment(offerId)}`,
          headers: { "x-sonar-playback-player": proof },
        }),
      requestHandoff: (input: {
        readonly proof: string;
        readonly offerId: string;
        readonly body: BodyOf<"post", "/api/v1/playback/offers/{offerId}/request">;
      }) =>
        requestJson(ApiSchemas.RequestedPlaybackHandoff, {
          method: "POST",
          path: `/api/v1/playback/offers/${segment(input.offerId)}/request`,
          body: input.body,
          headers: { "x-sonar-playback-player": input.proof },
        }),
      confirmHandoff: (input: {
        readonly proof: string;
        readonly offerId: string;
        readonly body: BodyOf<"put", "/api/v1/playback/offers/{offerId}/confirmation">;
      }) =>
        requestJson(ApiSchemas.PlaybackGranted, {
          method: "PUT",
          path: `/api/v1/playback/offers/${segment(input.offerId)}/confirmation`,
          body: input.body,
          headers: { "x-sonar-playback-player": input.proof },
        }),
      sendCommand: (input: {
        readonly proof: string;
        readonly offerId: string;
        readonly body: BodyOf<"post", "/api/v1/playback/offers/{offerId}/command">;
      }) =>
        requestJson(ApiSchemas.PlaybackRemoteCommandAck, {
          method: "POST",
          path: `/api/v1/playback/offers/${segment(input.offerId)}/command`,
          body: input.body,
          headers: { "x-sonar-playback-player": input.proof },
        }),
      openEvents: (proof: string, signal?: AbortSignal): Promise<Response> =>
        fetchImpl(`${baseUrl}/api/v1/playback/events`, {
          method: "GET",
          credentials,
          headers: {
            ...authorization,
            accept: "text/event-stream",
            "x-sonar-playback-player": proof,
          },
          ...(signal === undefined ? {} : { signal }),
        }),
    },
    setFavorite: (input: { readonly trackId: string; readonly favorite: boolean }) =>
      requestVoid({
        method: input.favorite ? "PUT" : "DELETE",
        path: `/api/v1/tracks/${segment(input.trackId)}/favorite`,
      }),
    annotation: (target: {
      readonly targetType: AnnotationTargetType;
      readonly targetId: string;
    }) =>
      requestJson(ApiSchemas.Annotation, {
        method: "GET",
        path: `/api/v1/annotations/${target.targetType}/${segment(target.targetId)}`,
      }),
    annotate: (input: {
      readonly targetType: AnnotationTargetType;
      readonly targetId: string;
      readonly change: BodyOf<"patch", "/api/v1/annotations/{targetType}/{targetId}">;
    }) =>
      requestJson(ApiSchemas.Annotation, {
        method: "PATCH",
        path: `/api/v1/annotations/${input.targetType}/${segment(input.targetId)}`,
        body: input.change,
      }),
    albums: (query?: QueryOf<"/api/v1/albums">) =>
      requestJson(ApiSchemas.AlbumList, { method: "GET", path: "/api/v1/albums", query }),
    album: (albumId: string) =>
      requestJson(ApiSchemas.AlbumDetail, {
        method: "GET",
        path: `/api/v1/albums/${segment(albumId)}`,
      }),
    artists: (query?: QueryOf<"/api/v1/artists">) =>
      requestJson(ApiSchemas.ArtistList, { method: "GET", path: "/api/v1/artists", query }),
    artist: (artistId: string) =>
      requestJson(ApiSchemas.Artist, {
        method: "GET",
        path: `/api/v1/artists/${segment(artistId)}`,
      }),
    artistOverview: (artistId: string) =>
      requestJson(ApiSchemas.ArtistOverview, {
        method: "GET",
        path: `/api/v1/artists/${segment(artistId)}/overview`,
      }),
    follow: (artistId: string) =>
      requestJson(ApiSchemas.ArtistFollow, {
        method: "PUT",
        path: `/api/v1/artists/${segment(artistId)}/follow`,
      }),
    unfollow: (artistId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/artists/${segment(artistId)}/follow` }),
    follows: (query?: QueryOf<"/api/v1/artist-follows">) =>
      requestJson(ApiSchemas.ArtistFollowList, {
        method: "GET",
        path: "/api/v1/artist-follows",
        query,
      }),
    followedReleases: (query?: QueryOf<"/api/v1/artist-follows/releases">) =>
      requestJson(ApiSchemas.FollowedReleases, {
        method: "GET",
        path: "/api/v1/artist-follows/releases",
        query,
      }),
    search: (query: QueryOf<"/api/v1/search">) =>
      requestJson(ApiSchemas.SearchResponse, { method: "GET", path: "/api/v1/search", query }),
    searchRemote: (query: QueryOf<"/api/v1/search/remote">) =>
      requestJson(ApiSchemas.RemoteSearchResponse, {
        method: "GET",
        path: "/api/v1/search/remote",
        query,
      }),
    stats: () =>
      requestJson(ApiSchemas.LibraryStats, { method: "GET", path: "/api/v1/library/stats" }),
    export: () =>
      requestJson(ApiSchemas.LibraryExport, { method: "GET", path: "/api/v1/library/export" }),
    paths: () =>
      requestJson(ApiSchemas.LibraryPaths, { method: "GET", path: "/api/v1/library/paths" }),
    scan: (body: BodyOf<"post", "/api/v1/library/scan"> = {}) =>
      requestJson(ApiSchemas.Job, { method: "POST", path: "/api/v1/library/scan", body }),
    updatePaths: (body: BodyOf<"put", "/api/v1/library/paths">) =>
      requestJson(ApiSchemas.LibraryPaths, {
        method: "PUT",
        path: "/api/v1/library/paths",
        body,
      }),
  };

  const tags = {
    facets: () => requestJson(ApiSchemas.FacetList, { method: "GET", path: "/api/v1/facets" }),
    list: (query?: QueryOf<"/api/v1/tags">) =>
      requestJson(ApiSchemas.TagList, { method: "GET", path: "/api/v1/tags", query }),
    graph: (query?: QueryOf<"/api/v1/tags/graph">) =>
      requestJson(ApiSchemas.TagGraph, { method: "GET", path: "/api/v1/tags/graph", query }),
    tag: (tagId: string) =>
      requestJson(ApiSchemas.Tag, { method: "GET", path: `/api/v1/tags/${segment(tagId)}` }),
    create: (body: BodyOf<"post", "/api/v1/tags">) =>
      requestJson(ApiSchemas.Tag, { method: "POST", path: "/api/v1/tags", body }),
    update: (tagId: string, body: BodyOf<"patch", "/api/v1/tags/{tagId}">) =>
      requestJson(ApiSchemas.Tag, {
        method: "PATCH",
        path: `/api/v1/tags/${segment(tagId)}`,
        body,
      }),
    remove: (tagId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/tags/${segment(tagId)}` }),
    addAlias: (tagId: string, alias: BodyOf<"post", "/api/v1/tags/{tagId}/aliases">["alias"]) =>
      requestJson(ApiSchemas.Tag, {
        method: "POST",
        path: `/api/v1/tags/${segment(tagId)}/aliases`,
        body: { alias },
      }),
    removeAlias: (tagId: string, alias: string) =>
      requestVoid({
        method: "DELETE",
        path: `/api/v1/tags/${segment(tagId)}/aliases/${segment(alias)}`,
      }),
    replaceParents: (
      tagId: string,
      parents: BodyOf<"put", "/api/v1/tags/{tagId}/parents">["parents"],
    ) =>
      requestJson(ApiSchemas.Tag, {
        method: "PUT",
        path: `/api/v1/tags/${segment(tagId)}/parents`,
        body: { parents },
      }),
    tracks: (tagId: string, query?: QueryOf<"/api/v1/tags/{tagId}/tracks">) =>
      requestJson(ApiSchemas.TrackList, {
        method: "GET",
        path: `/api/v1/tags/${segment(tagId)}/tracks`,
        query,
      }),
    forTrack: (trackId: string, includeInherited = true) =>
      requestJson(ApiSchemas.AssertionViewList, {
        method: "GET",
        path: `/api/v1/tracks/${segment(trackId)}/tags`,
        query: { includeInherited },
      }),
    replaceForTrack: (
      trackId: string,
      assertions: BodyOf<"put", "/api/v1/tracks/{trackId}/tags">["assertions"],
    ) =>
      requestJson(ApiSchemas.AssertionViewList, {
        method: "PUT",
        path: `/api/v1/tracks/${segment(trackId)}/tags`,
        body: { assertions },
      }),
    replaceForAlbum: (
      albumId: string,
      assertions: BodyOf<"put", "/api/v1/albums/{albumId}/tags">["assertions"],
    ) =>
      requestJson(ApiSchemas.AssertionViewList, {
        method: "PUT",
        path: `/api/v1/albums/${segment(albumId)}/tags`,
        body: { assertions },
      }),
    replaceForArtist: (
      artistId: string,
      assertions: BodyOf<"put", "/api/v1/artists/{artistId}/tags">["assertions"],
    ) =>
      requestJson(ApiSchemas.AssertionViewList, {
        method: "PUT",
        path: `/api/v1/artists/${segment(artistId)}/tags`,
        body: { assertions },
      }),
    forAlbum: (albumId: string, includeInherited = true) =>
      requestJson(ApiSchemas.AssertionViewList, {
        method: "GET",
        path: `/api/v1/albums/${segment(albumId)}/tags`,
        query: { includeInherited },
      }),
    forArtist: (artistId: string, includeInherited = true) =>
      requestJson(ApiSchemas.AssertionViewList, {
        method: "GET",
        path: `/api/v1/artists/${segment(artistId)}/tags`,
        query: { includeInherited },
      }),
    bulk: (body: BodyOf<"post", "/api/v1/tags/bulk">) =>
      requestJson(ApiSchemas.BulkTagResult, { method: "POST", path: "/api/v1/tags/bulk", body }),
  };

  const playlists = {
    list: (query?: QueryOf<"/api/v1/playlists">) =>
      requestJson(ApiSchemas.PlaylistList, { method: "GET", path: "/api/v1/playlists", query }),
    get: (playlistId: string) =>
      requestJson(ApiSchemas.Playlist, {
        method: "GET",
        path: `/api/v1/playlists/${segment(playlistId)}`,
      }),
    create: (body: BodyOf<"post", "/api/v1/playlists">) =>
      requestJson(ApiSchemas.Playlist, { method: "POST", path: "/api/v1/playlists", body }),
    update: (playlistId: string, body: BodyOf<"patch", "/api/v1/playlists/{playlistId}">) =>
      requestJson(ApiSchemas.Playlist, {
        method: "PATCH",
        path: `/api/v1/playlists/${segment(playlistId)}`,
        body,
      }),
    remove: (playlistId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/playlists/${segment(playlistId)}` }),
    items: (playlistId: string, query?: QueryOf<"/api/v1/playlists/{playlistId}/items">) =>
      requestJson(ApiSchemas.PlaylistItemList, {
        method: "GET",
        path: `/api/v1/playlists/${segment(playlistId)}/items`,
        query,
      }),
    updateItem: (input: {
      playlistId: string;
      trackId: string;
      body: BodyOf<"patch", "/api/v1/playlists/{playlistId}/items/{trackId}">;
    }) =>
      requestJson(ApiSchemas.PlaylistItemDetail, {
        method: "PATCH",
        path: `/api/v1/playlists/${segment(input.playlistId)}/items/${segment(input.trackId)}`,
        body: input.body,
      }),
    removeItem: (playlistId: string, trackId: string) =>
      requestVoid({
        method: "DELETE",
        path: `/api/v1/playlists/${segment(playlistId)}/items/${segment(trackId)}`,
      }),
    addItem: (playlistId: string, body: BodyOf<"post", "/api/v1/playlists/{playlistId}/items">) =>
      requestJson(ApiSchemas.PlaylistItemDetail, {
        method: "POST",
        path: `/api/v1/playlists/${segment(playlistId)}/items`,
        body,
      }),
    resolve: (playlistId: string) =>
      requestJson(ApiSchemas.PlaylistResolveResult, {
        method: "POST",
        path: `/api/v1/playlists/${segment(playlistId)}/resolve`,
      }),
    freeze: (playlistId: string) =>
      requestJson(ApiSchemas.Playlist, {
        method: "POST",
        path: `/api/v1/playlists/${segment(playlistId)}/freeze`,
      }),
  };

  const playlistFolders = {
    list: (query?: QueryOf<"/api/v1/playlist-folders">) =>
      requestJson(ApiSchemas.PlaylistFolderList, {
        method: "GET",
        path: "/api/v1/playlist-folders",
        query,
      }),
    get: (folderId: string) =>
      requestJson(ApiSchemas.PlaylistFolder, {
        method: "GET",
        path: `/api/v1/playlist-folders/${segment(folderId)}`,
      }),
    create: (body: BodyOf<"post", "/api/v1/playlist-folders">) =>
      requestJson(ApiSchemas.PlaylistFolder, {
        method: "POST",
        path: "/api/v1/playlist-folders",
        body,
      }),
    update: (folderId: string, body: BodyOf<"patch", "/api/v1/playlist-folders/{folderId}">) =>
      requestJson(ApiSchemas.PlaylistFolder, {
        method: "PATCH",
        path: `/api/v1/playlist-folders/${segment(folderId)}`,
        body,
      }),
    remove: (folderId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/playlist-folders/${segment(folderId)}` }),
  };

  const views = {
    list: () => requestJson(ApiSchemas.SavedViewList, { method: "GET", path: "/api/v1/views" }),
    create: (body: BodyOf<"post", "/api/v1/views">) =>
      requestJson(ApiSchemas.SavedView, { method: "POST", path: "/api/v1/views", body }),
    remove: (viewId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/views/${segment(viewId)}` }),
    run: (body: BodyOf<"post", "/api/v1/query">) =>
      requestJson(ApiSchemas.QueryResult, { method: "POST", path: "/api/v1/query", body }),
  };

  const scrobbles = {
    create: (body: BodyOf<"post", "/api/v1/scrobbles">) =>
      requestJson(ApiSchemas.Play, { method: "POST", path: "/api/v1/scrobbles", body }),
    list: (query?: QueryOf<"/api/v1/scrobbles">) =>
      requestJson(ApiSchemas.PlayList, { method: "GET", path: "/api/v1/scrobbles", query }),
    settings: () =>
      requestJson(ApiSchemas.ScrobblingStatus, {
        method: "GET",
        path: "/api/v1/settings/scrobbling",
      }),
    updateSettings: (body: BodyOf<"patch", "/api/v1/settings/scrobbling">) =>
      requestJson(ApiSchemas.ScrobblingStatus, {
        method: "PATCH",
        path: "/api/v1/settings/scrobbling",
        body,
      }),
    retryPending: () =>
      requestJson(ApiSchemas.ScrobbleRetryResult, {
        method: "POST",
        path: "/api/v1/settings/scrobbling/retry",
      }),
    lastfmStart: () =>
      requestJson(ApiSchemas.LastfmStart, { method: "POST", path: "/api/v1/lastfm/auth/start" }),
    lastfmFinish: (token: BodyOf<"post", "/api/v1/lastfm/auth/finish">["token"]) =>
      requestJson(ApiSchemas.ScrobblingStatus, {
        method: "POST",
        path: "/api/v1/lastfm/auth/finish",
        body: { token },
      }),
    services: () =>
      requestJson(ApiSchemas.ScrobblerList, {
        method: "GET",
        path: "/api/v1/settings/scrobblers",
      }),
    connectService: (input: {
      readonly pluginId: string;
      readonly scrobblerId: string;
      readonly body: BodyOf<"put", "/api/v1/settings/scrobblers/{pluginId}/{scrobblerId}">;
    }) =>
      requestJson(ApiSchemas.Scrobbler, {
        method: "PUT",
        path: `/api/v1/settings/scrobblers/${segment(input.pluginId)}/${segment(input.scrobblerId)}`,
        body: input.body,
      }),
    disconnectService: (input: { readonly pluginId: string; readonly scrobblerId: string }) =>
      requestVoid({
        method: "DELETE",
        path: `/api/v1/settings/scrobblers/${segment(input.pluginId)}/${segment(input.scrobblerId)}`,
      }),
    lastfmDisconnect: () => requestVoid({ method: "DELETE", path: "/api/v1/lastfm/connection" }),
  };

  const appearance = {
    settings: () =>
      requestJson(ApiSchemas.AppearanceSettings, {
        method: "GET",
        path: "/api/v1/settings/appearance",
      }),
    update: (body: BodyOf<"put", "/api/v1/settings/appearance">) =>
      requestJson(ApiSchemas.AppearanceSettings, {
        method: "PUT",
        path: "/api/v1/settings/appearance",
        body,
      }),
  };

  const subsonic = {
    settings: () =>
      requestJson(ApiSchemas.SubsonicSettings, {
        method: "GET",
        path: "/api/v1/settings/subsonic",
      }),
    rotate: () =>
      requestJson(ApiSchemas.SubsonicPassword, {
        method: "PUT",
        path: "/api/v1/settings/subsonic",
      }),
    revoke: () => requestVoid({ method: "DELETE", path: "/api/v1/settings/subsonic" }),
  };

  const integrations = {
    status: () =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "GET",
        path: "/api/v1/settings/integrations",
      }),
    updateLidarr: (body: BodyOf<"put", "/api/v1/settings/integrations/lidarr">) =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "PUT",
        path: "/api/v1/settings/integrations/lidarr",
        body,
      }),
    clearLidarr: () =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "DELETE",
        path: "/api/v1/settings/integrations/lidarr",
      }),
    updateLastfm: (body: BodyOf<"put", "/api/v1/settings/integrations/lastfm">) =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "PUT",
        path: "/api/v1/settings/integrations/lastfm",
        body,
      }),
    clearLastfm: () =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "DELETE",
        path: "/api/v1/settings/integrations/lastfm",
      }),
    updateDiscogs: (body: BodyOf<"put", "/api/v1/settings/integrations/discogs">) =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "PUT",
        path: "/api/v1/settings/integrations/discogs",
        body,
      }),
    clearDiscogs: () =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "DELETE",
        path: "/api/v1/settings/integrations/discogs",
      }),
    updateSearch: (body: BodyOf<"put", "/api/v1/settings/integrations/search">) =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "PUT",
        path: "/api/v1/settings/integrations/search",
        body,
      }),
    clearSearch: () =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "DELETE",
        path: "/api/v1/settings/integrations/search",
      }),
    updateListenbrainz: (body: BodyOf<"put", "/api/v1/settings/integrations/listenbrainz">) =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "PUT",
        path: "/api/v1/settings/integrations/listenbrainz",
        body,
      }),
    clearListenbrainz: () =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "DELETE",
        path: "/api/v1/settings/integrations/listenbrainz",
      }),
    updateLyrics: (body: BodyOf<"put", "/api/v1/settings/integrations/lyrics">) =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "PUT",
        path: "/api/v1/settings/integrations/lyrics",
        body,
      }),
    clearLyrics: () =>
      requestJson(ApiSchemas.IntegrationsStatus, {
        method: "DELETE",
        path: "/api/v1/settings/integrations/lyrics",
      }),
  };

  const apiTokens = {
    list: () =>
      requestJson(ApiSchemas.ApiTokenList, {
        method: "GET",
        path: "/api/v1/settings/api-tokens",
      }),
    create: (body: BodyOf<"post", "/api/v1/settings/api-tokens">) =>
      requestJson(ApiSchemas.ApiTokenCreated, {
        method: "POST",
        path: "/api/v1/settings/api-tokens",
        body,
      }),
    revoke: (tokenId: string) =>
      requestVoid({
        method: "DELETE",
        path: `/api/v1/settings/api-tokens/${segment(tokenId)}`,
      }),
  };

  const security = {
    events: (query?: QueryOf<"/api/v1/settings/security-events">) =>
      requestJson(ApiSchemas.SecurityEventList, {
        method: "GET",
        path: "/api/v1/settings/security-events",
        query,
      }),
    alerts: () =>
      requestJson(ApiSchemas.SecurityAlerts, {
        method: "GET",
        path: "/api/v1/settings/security-alerts",
      }),
    markSeen: (eventIds: ReadonlyArray<string>) =>
      requestVoid({
        method: "POST",
        path: "/api/v1/settings/security-alerts/seen",
        body: { eventIds },
      }),
    serverKey: () =>
      requestJson(ApiSchemas.ServerKey, { method: "GET", path: "/api/v1/settings/server-key" }),
    setServerKey: (body: BodyOf<"put", "/api/v1/settings/server-key">) =>
      requestJson(ApiSchemas.ServerKey, {
        method: "PUT",
        path: "/api/v1/settings/server-key",
        body,
      }),
  };

  const discovery = {
    search: (query: QueryOf<"/api/v1/discover/search">) =>
      requestJson(ApiSchemas.DiscoverResultList, {
        method: "GET",
        path: "/api/v1/discover/search",
        query,
      }),
    discogs: (query: QueryOf<"/api/v1/discover/discogs">) =>
      requestJson(ApiSchemas.DiscogsDiscoverResponse, {
        method: "GET",
        path: "/api/v1/discover/discogs",
        query,
      }),
  };

  const mixes = {
    weekly: (signal?: AbortSignal) =>
      requestJson(ApiSchemas.WeeklyMix, { method: "GET", path: "/api/v1/mixes/weekly", signal }),
  };

  const recommendations = {
    list: (query?: QueryOf<"/api/v1/recommendations">, signal?: AbortSignal) =>
      requestJson(ApiSchemas.Recommendations, {
        method: "GET",
        path: "/api/v1/recommendations",
        query,
        signal,
      }),
  };

  const acquisition = {
    create: (body: BodyOf<"post", "/api/v1/acquisition/requests">) =>
      requestJson(ApiSchemas.AcquisitionCreateResponse, {
        method: "POST",
        path: "/api/v1/acquisition/requests",
        body,
      }),
    list: (query?: QueryOf<"/api/v1/acquisition/requests">) =>
      requestJson(ApiSchemas.AcquisitionRequestList, {
        method: "GET",
        path: "/api/v1/acquisition/requests",
        query,
      }),
    get: (requestId: string) =>
      requestJson(ApiSchemas.AcquisitionRequest, {
        method: "GET",
        path: `/api/v1/acquisition/requests/${segment(requestId)}`,
      }),
    cancel: (requestId: string) =>
      requestJson(ApiSchemas.AcquisitionRequest, {
        method: "POST",
        path: `/api/v1/acquisition/requests/${segment(requestId)}/cancel`,
      }),
  };

  const importApi = {
    ytmusic: (body: BodyOf<"post", "/api/v1/imports/ytmusic">) =>
      requestJson(ApiSchemas.ImportAccepted, {
        method: "POST",
        path: "/api/v1/imports/ytmusic",
        body,
      }),
    list: (query?: QueryOf<"/api/v1/imports">) =>
      requestJson(ApiSchemas.ImportList, { method: "GET", path: "/api/v1/imports", query }),
    get: (importId: string) =>
      requestJson(ApiSchemas.ImportReport, {
        method: "GET",
        path: `/api/v1/imports/${segment(importId)}`,
      }),
  };

  const plugins = {
    list: () => requestJson(ApiSchemas.PluginList, { method: "GET", path: "/api/v1/plugins" }),
    action: (request: {
      readonly pluginId: string;
      readonly action: string;
      readonly input?:
        | BodyOf<"post", "/api/v1/plugins/{pluginId}/actions/{action}">["input"]
        | undefined;
    }) =>
      requestJson(ApiSchemas.PluginActionResult, {
        method: "POST",
        path: `/api/v1/plugins/${segment(request.pluginId)}/actions/${segment(request.action)}`,
        body: request.input === undefined ? {} : { input: request.input },
      }),
  };

  const jobs = {
    list: (query?: QueryOf<"/api/v1/jobs">) =>
      requestJson(ApiSchemas.JobList, { method: "GET", path: "/api/v1/jobs", query }),
    get: (jobId: string) =>
      requestJson(ApiSchemas.Job, { method: "GET", path: `/api/v1/jobs/${segment(jobId)}` }),
  };

  const urls = {
    apiDocs: () => `${baseUrl}/api/docs`,
    stream: (trackId: string, query?: QueryOf<"/api/v1/stream/{trackId}">) =>
      `${baseUrl}/api/v1/stream/${segment(trackId)}${queryString(query)}`,
    download: (trackId: string) => `${baseUrl}/api/v1/download/${segment(trackId)}`,
    videoStream: (videoId: string) => `${baseUrl}/api/v1/videos/${segment(videoId)}/stream`,
    cover: (kind: CoverKind, coverId: string) =>
      `${baseUrl}/api/v1/cover/${segment(kind)}/${segment(coverId)}`,
    remoteStream: (provider: AcquisitionProvider, providerId: string) =>
      `${baseUrl}/api/v1/stream/remote/${segment(provider)}/${segment(providerId)}`,
  };

  const social = {
    rooms: {
      list: (query?: QueryOf<"/api/v1/rooms">) =>
        requestJson(ApiSchemas.MyRooms, { method: "GET", path: "/api/v1/rooms", query }),
      create: (body: BodyOf<"post", "/api/v1/rooms">) =>
        requestJson(ApiSchemas.RoomCreated, { method: "POST", path: "/api/v1/rooms", body }),
      get: (roomId: string) =>
        requestJson(ApiSchemas.Room, { method: "GET", path: `/api/v1/rooms/${segment(roomId)}` }),
      mutateQueue: (input: {
        readonly roomId: string;
        readonly idempotencyKey: string;
        readonly body: BodyOf<"patch", "/api/v1/rooms/{roomId}">;
      }) =>
        requestVoid({
          method: "PATCH",
          path: `/api/v1/rooms/${segment(input.roomId)}`,
          body: input.body,
          headers: { "idempotency-key": input.idempotencyKey },
        }),
      close: (roomId: string) =>
        requestVoid({ method: "DELETE", path: `/api/v1/rooms/${segment(roomId)}` }),
      invitation: (invitationId: string) =>
        requestJson(ApiSchemas.SocialInvitation, {
          method: "GET",
          path: `/api/v1/room-invitations/${segment(invitationId)}`,
        }),
      accept: (invitationId: string) =>
        requestJson(ApiSchemas.RoomJoined, {
          method: "PUT",
          path: `/api/v1/room-invitations/${segment(invitationId)}/acceptance`,
        }),
      endInvitation: (invitationId: string) =>
        requestVoid({
          method: "DELETE",
          path: `/api/v1/room-invitations/${segment(invitationId)}`,
        }),
    },
    tasteBlends: {
      list: (query?: QueryOf<"/api/v1/taste-blends">) =>
        requestJson(ApiSchemas.MyTasteBlends, {
          method: "GET",
          path: "/api/v1/taste-blends",
          query,
        }),
      invite: (body: BodyOf<"post", "/api/v1/taste-blends">) =>
        requestJson(ApiSchemas.TasteBlendCreated, {
          method: "POST",
          path: "/api/v1/taste-blends",
          body,
        }),
      invitation: (blendId: string) =>
        requestJson(ApiSchemas.SocialInvitation, {
          method: "GET",
          path: `/api/v1/taste-blends/${segment(blendId)}`,
        }),
      accept: (blendId: string) =>
        requestVoid({
          method: "PUT",
          path: `/api/v1/taste-blends/${segment(blendId)}/acceptance`,
        }),
      revoke: (blendId: string) =>
        requestVoid({ method: "DELETE", path: `/api/v1/taste-blends/${segment(blendId)}` }),
      result: (blendId: string) =>
        requestJson(ApiSchemas.TasteBlendResult, {
          method: "GET",
          path: `/api/v1/taste-blends/${segment(blendId)}/result`,
        }),
    },
  };

  const federation = {
    get: () => requestJson(ApiSchemas.Federation, { method: "GET", path: "/api/v1/federation" }),
    createGrant: (body: BodyOf<"post", "/api/v1/federation/grants">) =>
      requestJson(ApiSchemas.FederationGrantCreated, {
        method: "POST",
        path: "/api/v1/federation/grants",
        body,
      }),
    revokeGrant: (grantId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/federation/grants/${segment(grantId)}` }),
    addPeer: (body: BodyOf<"post", "/api/v1/federation/peers">) =>
      requestJson(ApiSchemas.FederationPeer, {
        method: "POST",
        path: "/api/v1/federation/peers",
        body,
      }),
    removePeer: (peerId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/federation/peers/${segment(peerId)}` }),
    syncPeer: (peerId: string) =>
      requestJson(ApiSchemas.FederationPeer, {
        method: "POST",
        path: `/api/v1/federation/peers/${segment(peerId)}/sync`,
      }),
  };

  const system = {
    health: () => requestJson(ApiSchemas.Health, { method: "GET", path: "/health" }),
    version: () => requestJson(ApiSchemas.Version, { method: "GET", path: "/version" }),
  };

  return {
    auth,
    users,
    library,
    tags,
    playlists,
    playlistFolders,
    views,
    scrobbles,
    appearance,
    subsonic,
    integrations,
    apiTokens,
    security,
    discovery,
    mixes,
    recommendations,
    acquisition,
    importApi,
    plugins,
    jobs,
    urls,
    social,
    federation,
    system,
  };
};

export type SonarClient = ReturnType<typeof createClient>;
