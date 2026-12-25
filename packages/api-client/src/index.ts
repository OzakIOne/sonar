import { Option, Schema } from "effect";
import type { components } from "./generated.ts";
import * as ApiSchemas from "./schemas.ts";

type Schemas = components["schemas"];
export type User = Schemas["User"];
export type Track = Schemas["Track"];
export type Video = Schemas["Video"];
export type VideoList = Schemas["VideoList"];
export type Album = Schemas["Album"];
export type AlbumDetail = Schemas["AlbumDetail"];
export type Artist = Schemas["Artist"];
export type Tag = Schemas["Tag"];
export type Facet = Schemas["Facet"];
export type AssertionView = Schemas["AssertionView"];
export type Playlist = Schemas["Playlist"];
export type PlaylistItemDetail = Schemas["PlaylistItemDetail"];
export type Problem = Schemas["Problem"];
export type QueryResult = Schemas["QueryResult"];
export type SearchResponse = Schemas["SearchResponse"];
export type Play = Schemas["Play"];
export type ScrobblingStatus = Schemas["ScrobblingStatus"];
export type AppearanceSettings = Schemas["AppearanceSettings"];
export type SubsonicSettings = Schemas["SubsonicSettings"];
export type IntegrationsStatus = Schemas["IntegrationsStatus"];
export type LibraryPaths = Schemas["LibraryPaths"];
export type Federation = Schemas["Federation"];
export type FederationPeer = Schemas["FederationPeer"];
export type FederationGrantCreated = Schemas["FederationGrantCreated"];
export type SubsonicPassword = Schemas["SubsonicPassword"];
export type DiscoverResult = Schemas["DiscoverResult"];
export type AcquisitionRequest = Schemas["AcquisitionRequest"];
export type AcquisitionCreateResult = typeof ApiSchemas.AcquisitionCreateResponse.Type;
export type ImportReport = Schemas["ImportReport"];
export type Job = Schemas["Job"];
export type TrackList = Schemas["TrackList"];
export type AlbumList = Schemas["AlbumList"];
export type ArtistList = Schemas["ArtistList"];
export type ArtistOverview = Schemas["ArtistOverview"];
export type Annotation = Schemas["Annotation"];
export type AnnotationTargetType = Schemas["AnnotationTargetType"];
export type AnnotationChange = Schemas["AnnotationChange"];
export type ArtistFollow = Schemas["ArtistFollow"];
export type FollowedReleases = Schemas["FollowedReleases"];
export type PlaylistList = Schemas["PlaylistList"];
export type PlaylistFolder = Schemas["PlaylistFolder"];
export type PlaylistFolderList = Schemas["PlaylistFolderList"];
export type TagList = Schemas["TagList"];
export type Me = Schemas["Me"];
export type SavedView = Schemas["SavedView"];
export type PluginInfo = Schemas["PluginInfo"];
export type PluginTheme = Schemas["PluginTheme"];
export type PluginUi = Schemas["PluginUi"];
export type PluginUiSlot = Schemas["PluginUiSlot"];
export type PluginActionResult = Schemas["PluginActionResult"];
export type PlaylistResolveResult = Schemas["PlaylistResolveResult"];
export type FacetName = Schemas["FacetName"];
export type AcquisitionProvider = Schemas["AcquisitionProvider"];
export type CoverKind = Schemas["CoverKind"];
export type LibraryExport = typeof ApiSchemas.LibraryExport.Type;

export type TagListDto = Schemas["TagList"];
export type PluginListDto = Schemas["PluginList"];
export type PlaylistItemsList = Schemas["PlaylistItemList"];
export type AssertionList = Schemas["AssertionViewList"];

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
}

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
  const credentials = options.credentials ?? "include";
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
    const headers: Record<string, string> = { ...input.headers };
    if (input.body !== undefined) headers["content-type"] = "application/json";
    if (input.method !== "GET" && input.method !== "HEAD") {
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
    setup: (body: { username: string; password: string; displayName?: string }) =>
      requestJson(ApiSchemas.Me, { method: "POST", path: "/api/v1/auth/setup", body }),
    login: (body: { username: string; password: string }) =>
      requestJson(ApiSchemas.Me, { method: "POST", path: "/api/v1/auth/login", body }),
    logout: async () => {
      await requestVoid({ method: "POST", path: "/api/v1/auth/logout" });
      csrfToken = undefined;
    },
    me: () => requestJson(ApiSchemas.Me, { method: "GET", path: "/api/v1/auth/me" }),
    updateMe: (body: { displayName?: string; currentPassword?: string; newPassword?: string }) =>
      requestJson(ApiSchemas.Me, { method: "PATCH", path: "/api/v1/auth/me", body }),
    get csrf() {
      return csrfToken;
    },
    clearCsrf: () => {
      csrfToken = undefined;
    },
  };

  const users = {
    list: (query?: Query) =>
      requestJson(ApiSchemas.UserList, { method: "GET", path: "/api/v1/users", query }),
    create: (body: { username: string; password: string; displayName?: string }) =>
      requestJson(ApiSchemas.User, { method: "POST", path: "/api/v1/users", body }),
    update: (userId: string, body: { displayName?: string; password?: string }) =>
      requestJson(ApiSchemas.User, {
        method: "PATCH",
        path: `/api/v1/users/${segment(userId)}`,
        body,
      }),
    remove: (userId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/users/${segment(userId)}` }),
  };

  const library = {
    tracks: (query?: Query) =>
      requestJson(ApiSchemas.TrackList, { method: "GET", path: "/api/v1/tracks", query }),
    videos: (query?: Query) =>
      requestJson(ApiSchemas.VideoList, { method: "GET", path: "/api/v1/videos", query }),
    track: (trackId: string, signal?: AbortSignal) =>
      requestJson(ApiSchemas.Track, {
        method: "GET",
        path: `/api/v1/tracks/${segment(trackId)}`,
        signal,
      }),
    similarTracks: (trackId: string, query?: { readonly limit?: number }) =>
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
      create: (body: {
        readonly targetType: "track" | "album" | "playlist";
        readonly targetId: string;
        readonly expiresInDays?: number | null;
      }) => requestJson(ApiSchemas.ShareLink, { method: "POST", path: "/api/v1/shares", body }),
      remove: (shareId: string) =>
        requestVoid({ method: "DELETE", path: `/api/v1/shares/${segment(shareId)}` }),
      resolvePublic: (token: string) =>
        requestJson(ApiSchemas.PublicShare, {
          method: "GET",
          path: `/api/v1/public/shares/${segment(token)}`,
        }),
    },
    playback: {
      registerPlayer: (body: { readonly name: string }) =>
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
        readonly body: { readonly trackId: string | null; readonly playing: boolean };
      }) =>
        requestVoid({
          method: "PUT",
          path: "/api/v1/playback/presence",
          body: input.body,
          headers: { "x-sonar-playback-player": input.proof },
        }),
      startTransfer: (input: {
        readonly proof: string;
        readonly body: { readonly sourcePlayerId: string; readonly destinationPlayerId: string };
      }) =>
        requestJson(ApiSchemas.PlaybackTransfer, {
          method: "POST",
          path: "/api/v1/playback/transfers",
          body: input.body,
          headers: { "x-sonar-playback-player": input.proof },
        }),
      listOffers: (proof: string, query?: Query) =>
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
        readonly body: { readonly controlVersion: number };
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
        readonly body: {
          readonly requestId: string;
          readonly controlVersion: number;
          readonly snapshot: {
            readonly trackIds: ReadonlyArray<string>;
            readonly currentIndex: number;
            readonly positionMs: number;
            readonly wasPlaying: boolean;
          };
        };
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
        readonly body: {
          readonly action: "play" | "pause" | "next" | "previous" | "seek";
          readonly positionMs?: number | null;
        };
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
      readonly change: AnnotationChange;
    }) =>
      requestJson(ApiSchemas.Annotation, {
        method: "PATCH",
        path: `/api/v1/annotations/${input.targetType}/${segment(input.targetId)}`,
        body: input.change,
      }),
    albums: (query?: Query) =>
      requestJson(ApiSchemas.AlbumList, { method: "GET", path: "/api/v1/albums", query }),
    album: (albumId: string) =>
      requestJson(ApiSchemas.AlbumDetail, {
        method: "GET",
        path: `/api/v1/albums/${segment(albumId)}`,
      }),
    artists: (query?: Query) =>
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
    follows: (query?: { readonly limit?: number; readonly offset?: number }) =>
      requestJson(ApiSchemas.ArtistFollowList, {
        method: "GET",
        path: "/api/v1/artist-follows",
        query,
      }),
    followedReleases: (query?: { readonly pastDays?: number; readonly futureDays?: number }) =>
      requestJson(ApiSchemas.FollowedReleases, {
        method: "GET",
        path: "/api/v1/artist-follows/releases",
        query,
      }),
    search: (query: {
      q: string;
      types?: ReadonlyArray<string>;
      limit?: number;
      offset?: number;
    }) => requestJson(ApiSchemas.SearchResponse, { method: "GET", path: "/api/v1/search", query }),
    searchRemote: (query: {
      q: string;
      provider: typeof ApiSchemas.SearchProviderName.Type;
      types?: ReadonlyArray<string>;
      limit?: number;
    }) =>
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
    scan: (body: { full?: boolean } = {}) =>
      requestJson(ApiSchemas.Job, { method: "POST", path: "/api/v1/library/scan", body }),
    updatePaths: (body: {
      inboxDir?: string;
      libraryDir?: string;
      folders?: ReadonlyArray<string>;
    }) =>
      requestJson(ApiSchemas.LibraryPaths, {
        method: "PUT",
        path: "/api/v1/library/paths",
        body,
      }),
  };

  const tags = {
    facets: () => requestJson(ApiSchemas.FacetList, { method: "GET", path: "/api/v1/facets" }),
    list: (query?: Query) =>
      requestJson(ApiSchemas.TagList, { method: "GET", path: "/api/v1/tags", query }),
    tag: (tagId: string) =>
      requestJson(ApiSchemas.Tag, { method: "GET", path: `/api/v1/tags/${segment(tagId)}` }),
    create: (body: {
      facet: FacetName;
      slug: string;
      name: string;
      color?: string | null;
      hidden?: boolean;
      parents?: ReadonlyArray<string>;
      aliases?: ReadonlyArray<string>;
    }) => requestJson(ApiSchemas.Tag, { method: "POST", path: "/api/v1/tags", body }),
    update: (tagId: string, body: { name?: string; color?: string | null; hidden?: boolean }) =>
      requestJson(ApiSchemas.Tag, {
        method: "PATCH",
        path: `/api/v1/tags/${segment(tagId)}`,
        body,
      }),
    remove: (tagId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/tags/${segment(tagId)}` }),
    addAlias: (tagId: string, alias: string) =>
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
    replaceParents: (tagId: string, parents: ReadonlyArray<string>) =>
      requestJson(ApiSchemas.Tag, {
        method: "PUT",
        path: `/api/v1/tags/${segment(tagId)}/parents`,
        body: { parents },
      }),
    tracks: (tagId: string, query?: Query) =>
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
      assertions: ReadonlyArray<{ tagId: string; value?: string | number | null }>,
    ) =>
      requestJson(ApiSchemas.AssertionViewList, {
        method: "PUT",
        path: `/api/v1/tracks/${segment(trackId)}/tags`,
        body: { assertions },
      }),
    replaceForAlbum: (
      albumId: string,
      assertions: ReadonlyArray<{ tagId: string; value?: string | number | null }>,
    ) =>
      requestJson(ApiSchemas.AssertionViewList, {
        method: "PUT",
        path: `/api/v1/albums/${segment(albumId)}/tags`,
        body: { assertions },
      }),
    replaceForArtist: (
      artistId: string,
      assertions: ReadonlyArray<{ tagId: string; value?: string | number | null }>,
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
    bulk: (body: {
      targets: ReadonlyArray<{ type: "track" | "album" | "artist"; id: string }>;
      add: ReadonlyArray<string>;
      remove: ReadonlyArray<string>;
    }) =>
      requestJson(ApiSchemas.BulkTagResult, { method: "POST", path: "/api/v1/tags/bulk", body }),
  };

  const playlists = {
    list: (query?: Query) =>
      requestJson(ApiSchemas.PlaylistList, { method: "GET", path: "/api/v1/playlists", query }),
    get: (playlistId: string) =>
      requestJson(ApiSchemas.Playlist, {
        method: "GET",
        path: `/api/v1/playlists/${segment(playlistId)}`,
      }),
    create: (body: {
      name: string;
      description?: string | null;
      mode?: "manual" | "auto" | "hybrid";
      rule?: string | null;
      sortHint?: string;
      folderId?: string | null;
      items?: ReadonlyArray<{ trackId: string; position?: number; origin?: string }>;
    }) => requestJson(ApiSchemas.Playlist, { method: "POST", path: "/api/v1/playlists", body }),
    update: (playlistId: string, body: Schemas["UpdatePlaylistRequest"]) =>
      requestJson(ApiSchemas.Playlist, {
        method: "PATCH",
        path: `/api/v1/playlists/${segment(playlistId)}`,
        body,
      }),
    remove: (playlistId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/playlists/${segment(playlistId)}` }),
    items: (playlistId: string, query?: Query) =>
      requestJson(ApiSchemas.PlaylistItemList, {
        method: "GET",
        path: `/api/v1/playlists/${segment(playlistId)}/items`,
        query,
      }),
    updateItem: (input: {
      playlistId: string;
      trackId: string;
      body: Schemas["UpdatePlaylistItemRequest"];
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
    addItem: (
      playlistId: string,
      body: { trackId: string; position?: number; origin?: "manual" | "pin" | "exclusion" },
    ) =>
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
    list: (query?: Query) =>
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
    create: (body: Schemas["CreatePlaylistFolderRequest"]) =>
      requestJson(ApiSchemas.PlaylistFolder, {
        method: "POST",
        path: "/api/v1/playlist-folders",
        body,
      }),
    update: (folderId: string, body: Schemas["UpdatePlaylistFolderRequest"]) =>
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
    create: (body: { name: string; query: string; sort?: string | null }) =>
      requestJson(ApiSchemas.SavedView, { method: "POST", path: "/api/v1/views", body }),
    remove: (viewId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/views/${segment(viewId)}` }),
    run: (body: { query: string; limit?: number; offset?: number }) =>
      requestJson(ApiSchemas.QueryResult, { method: "POST", path: "/api/v1/query", body }),
  };

  const scrobbles = {
    create: (body: {
      trackId: string;
      playedAt: string;
      durationPlayedMs: number;
      source: "web" | "pwa" | "api";
    }) => requestJson(ApiSchemas.Play, { method: "POST", path: "/api/v1/scrobbles", body }),
    list: (query?: Query) =>
      requestJson(ApiSchemas.PlayList, { method: "GET", path: "/api/v1/scrobbles", query }),
    settings: () =>
      requestJson(ApiSchemas.ScrobblingStatus, {
        method: "GET",
        path: "/api/v1/settings/scrobbling",
      }),
    updateSettings: (body: { enabled?: boolean; listenbrainzToken?: string | null }) =>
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
    lastfmFinish: (token: string) =>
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
      readonly body: Schemas["ScrobblerConnect"];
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
    update: (body: { readonly theme?: string | null; readonly locale?: "fr" | "en" | null }) =>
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
    updateLidarr: (body: {
      url: string;
      apiKey?: string;
      rootFolder?: string;
      qualityProfileId?: number;
      metadataProfileId?: number;
    }) =>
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
    updateLastfm: (body: { apiKey: string; sharedSecret: string }) =>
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
    updateDiscogs: (body: { token: string }) =>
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
    updateSearch: (body: {
      providers: ReadonlyArray<typeof ApiSchemas.SearchProviderName.Type>;
      musicbrainzContact?: string;
    }) =>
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
    updateListenbrainz: (body: {
      apiUrl: string;
      labsUrl: string;
      recommendationsEnabled: boolean;
    }) =>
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
    updateLyrics: (body: { online: boolean }) =>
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

  const discovery = {
    search: (query: { q: string; providers?: ReadonlyArray<string>; limit?: number }) =>
      requestJson(ApiSchemas.DiscoverResultList, {
        method: "GET",
        path: "/api/v1/discover/search",
        query,
      }),
    discogs: (query: {
      q?: string;
      genre?: string;
      style?: string;
      year?: string;
      label?: string;
      type?: "master" | "release" | "artist";
      limit?: number;
    }) =>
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
    list: (query?: Query, signal?: AbortSignal) =>
      requestJson(ApiSchemas.Recommendations, {
        method: "GET",
        path: "/api/v1/recommendations",
        query,
        signal,
      }),
  };

  const acquisition = {
    create: (body: { provider: AcquisitionProvider; providerId: string; query?: string | null }) =>
      requestJson(ApiSchemas.AcquisitionCreateResponse, {
        method: "POST",
        path: "/api/v1/acquisition/requests",
        body,
      }),
    list: (query?: Query) =>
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
    ytmusic: (body: { headers?: Record<string, string>; takeoutPath?: string }) =>
      requestJson(ApiSchemas.ImportAccepted, {
        method: "POST",
        path: "/api/v1/imports/ytmusic",
        body,
      }),
    list: (query?: Query) =>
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
      readonly input?: Schema.Json | undefined;
    }) =>
      requestJson(ApiSchemas.PluginActionResult, {
        method: "POST",
        path: `/api/v1/plugins/${segment(request.pluginId)}/actions/${segment(request.action)}`,
        body: request.input === undefined ? {} : { input: request.input },
      }),
  };

  const jobs = {
    list: (query?: Query) =>
      requestJson(ApiSchemas.JobList, { method: "GET", path: "/api/v1/jobs", query }),
    get: (jobId: string) =>
      requestJson(ApiSchemas.Job, { method: "GET", path: `/api/v1/jobs/${segment(jobId)}` }),
  };

  const urls = {
    stream: (trackId: string, query?: { format?: string; maxBitrate?: number }) =>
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
      list: (query?: { readonly limit?: number; readonly offset?: number }) =>
        requestJson(ApiSchemas.MyRooms, { method: "GET", path: "/api/v1/rooms", query }),
      create: (body: { readonly recipientUsername: string }) =>
        requestJson(ApiSchemas.RoomCreated, { method: "POST", path: "/api/v1/rooms", body }),
      get: (roomId: string) =>
        requestJson(ApiSchemas.Room, { method: "GET", path: `/api/v1/rooms/${segment(roomId)}` }),
      mutateQueue: (input: {
        readonly roomId: string;
        readonly idempotencyKey: string;
        readonly body: typeof ApiSchemas.RoomQueueMutation.Type;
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
      list: (query?: { readonly limit?: number; readonly offset?: number }) =>
        requestJson(ApiSchemas.MyTasteBlends, {
          method: "GET",
          path: "/api/v1/taste-blends",
          query,
        }),
      invite: (body: { readonly recipientUsername: string }) =>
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
    createGrant: (body: { readonly name: string }) =>
      requestJson(ApiSchemas.FederationGrantCreated, {
        method: "POST",
        path: "/api/v1/federation/grants",
        body,
      }),
    revokeGrant: (grantId: string) =>
      requestVoid({ method: "DELETE", path: `/api/v1/federation/grants/${segment(grantId)}` }),
    addPeer: (body: { readonly name: string; readonly url: string; readonly token: string }) =>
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
