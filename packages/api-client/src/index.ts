import type { components } from "./generated.ts";

type Schemas = components["schemas"];
export type User = Schemas["User"];
export type Track = Schemas["Track"];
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
export type DiscoverResult = Schemas["DiscoverResult"];
export type AcquisitionRequest = Schemas["AcquisitionRequest"];
export type ImportReport = Schemas["ImportReport"];
export type Job = Schemas["Job"];
export type TrackList = Schemas["TrackList"];
export type AlbumList = Schemas["AlbumList"];
export type ArtistList = Schemas["ArtistList"];
export type PlaylistList = Schemas["PlaylistList"];
export type TagList = Schemas["TagList"];
export type Me = Schemas["Me"];
export type SavedView = Schemas["SavedView"];
export type PluginInfo = Schemas["PluginInfo"];
export type PluginActionResult = Schemas["PluginActionResult"];
export type PlaylistResolveResult = Schemas["PlaylistResolveResult"];

export interface TagListDto {
  readonly items: ReadonlyArray<Tag>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface PluginListDto {
  readonly items: ReadonlyArray<PluginInfo>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface PlaylistItemsList {
  readonly items: ReadonlyArray<PlaylistItemDetail>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface AssertionList {
  readonly items: ReadonlyArray<AssertionView>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export class SonarApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  readonly problem: unknown;

  constructor(input: { status: number; code: string; detail: string; problem: unknown }) {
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
  readonly fetch?: typeof fetch;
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

const readCookie = (name: string): string | undefined => {
  const doc: unknown = Reflect.get(globalThis, "document");
  if (typeof doc !== "object" || doc === null) return undefined;
  const cookie = Reflect.get(doc, "cookie");
  if (typeof cookie !== "string") return undefined;
  const prefix = `${name}=`;
  for (const part of cookie.split(";")) {
    const value = part.trim();
    if (value.startsWith(prefix)) return decodeURIComponent(value.slice(prefix.length));
  }
  return undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asProblem = (value: unknown): { code: string; detail: string } => {
  if (isRecord(value) && typeof value["code"] === "string") {
    return {
      code: value["code"],
      detail: typeof value["detail"] === "string" ? value["detail"] : value["code"],
    };
  }
  return { code: "unknown_error", detail: "Unexpected server error" };
};

export const createClient = (options: ClientOptions) => {
  const fetchImpl = options.fetch ?? fetch;
  const baseUrl = options.baseUrl.replace(/\/$/, "");
  const credentials = options.credentials ?? "same-origin";
  let csrfToken: string | undefined;

  const csrfCookie = options.csrfCookieName ?? "sonar_csrf";

  const captureCsrf = (payload: unknown): void => {
    if (isRecord(payload) && typeof payload["csrfToken"] === "string") {
      csrfToken = payload["csrfToken"];
    }
  };

  const request = async <T>(input: {
    readonly method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" | "HEAD";
    readonly path: string;
    readonly query?: Query | undefined;
    readonly body?: unknown;
  }): Promise<T> => {
    const headers: Record<string, string> = {};
    if (input.body !== undefined) headers["content-type"] = "application/json";
    if (input.method !== "GET" && input.method !== "HEAD") {
      const token = csrfToken ?? readCookie(csrfCookie);
      if (token !== undefined) headers["x-sonar-csrf"] = token;
    }
    const init: RequestInit = { method: input.method, headers, credentials };
    if (input.body !== undefined) init.body = JSON.stringify(input.body);
    const response = await fetchImpl(`${baseUrl}${input.path}${queryString(input.query)}`, init);
    if (response.status === 204) {
      captureCsrf(undefined);
      return undefined as T;
    }
    const text = await response.text();
    let payload: unknown = null;
    if (text.length > 0) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      const problem = asProblem(payload);
      throw new SonarApiError({
        status: response.status,
        code: problem.code,
        detail: problem.detail,
        problem: payload,
      });
    }
    captureCsrf(payload);
    return payload as T;
  };

  const auth = {
    status: () => request<Schemas["AuthStatus"]>({ method: "GET", path: "/api/v1/auth/status" }),
    setup: (body: { username: string; password: string; displayName?: string }) =>
      request<Me>({ method: "POST", path: "/api/v1/auth/setup", body }),
    login: (body: { username: string; password: string }) =>
      request<Me>({ method: "POST", path: "/api/v1/auth/login", body }),
    logout: async () => {
      await request<void>({ method: "POST", path: "/api/v1/auth/logout" });
      csrfToken = undefined;
    },
    me: () => request<Me>({ method: "GET", path: "/api/v1/auth/me" }),
    updateMe: (body: { displayName?: string; currentPassword?: string; newPassword?: string }) =>
      request<Me>({ method: "PATCH", path: "/api/v1/auth/me", body }),
    users: () => request<Schemas["UserList"]>({ method: "GET", path: "/api/v1/users" }),
    get csrf() {
      return csrfToken;
    },
  };

  const library = {
    tracks: (query?: Query) => request<TrackList>({ method: "GET", path: "/api/v1/tracks", query }),
    track: (trackId: string) =>
      request<Track>({ method: "GET", path: `/api/v1/tracks/${trackId}` }),
    setFavorite: (input: { readonly trackId: string; readonly favorite: boolean }) =>
      request<void>({
        method: input.favorite ? "PUT" : "DELETE",
        path: `/api/v1/tracks/${encodeURIComponent(input.trackId)}/favorite`,
      }),
    albums: (query?: Query) => request<AlbumList>({ method: "GET", path: "/api/v1/albums", query }),
    album: (albumId: string) =>
      request<Schemas["AlbumDetail"]>({ method: "GET", path: `/api/v1/albums/${albumId}` }),
    artists: (query?: Query) =>
      request<ArtistList>({ method: "GET", path: "/api/v1/artists", query }),
    artist: (artistId: string) =>
      request<Artist>({ method: "GET", path: `/api/v1/artists/${artistId}` }),
    search: (query: {
      q: string;
      types?: ReadonlyArray<string>;
      limit?: number;
      offset?: number;
    }) => request<SearchResponse>({ method: "GET", path: "/api/v1/search", query }),
    stats: () => request<Schemas["LibraryStats"]>({ method: "GET", path: "/api/v1/library/stats" }),
    export: () =>
      request<Schemas["LibraryExport"]>({ method: "GET", path: "/api/v1/library/export" }),
  };

  const tags = {
    facets: () => request<Schemas["FacetList"]>({ method: "GET", path: "/api/v1/facets" }),
    list: (query?: Query) => request<TagListDto>({ method: "GET", path: "/api/v1/tags", query }),
    tag: (tagId: string) => request<Tag>({ method: "GET", path: `/api/v1/tags/${tagId}` }),
    create: (body: {
      facet: string;
      slug: string;
      name: string;
      color?: string | null;
      hidden?: boolean;
      parents?: ReadonlyArray<string>;
      aliases?: ReadonlyArray<string>;
    }) => request<Tag>({ method: "POST", path: "/api/v1/tags", body }),
    update: (tagId: string, body: { name?: string; color?: string | null; hidden?: boolean }) =>
      request<Tag>({ method: "PATCH", path: `/api/v1/tags/${tagId}`, body }),
    remove: (tagId: string) => request<void>({ method: "DELETE", path: `/api/v1/tags/${tagId}` }),
    addAlias: (tagId: string, alias: string) =>
      request<Tag>({ method: "POST", path: `/api/v1/tags/${tagId}/aliases`, body: { alias } }),
    removeAlias: (tagId: string, alias: string) =>
      request<void>({
        method: "DELETE",
        path: `/api/v1/tags/${tagId}/aliases/${encodeURIComponent(alias)}`,
      }),
    replaceParents: (tagId: string, parents: ReadonlyArray<string>) =>
      request<Tag>({ method: "PUT", path: `/api/v1/tags/${tagId}/parents`, body: { parents } }),
    tracks: (tagId: string, query?: Query) =>
      request<TrackList>({ method: "GET", path: `/api/v1/tags/${tagId}/tracks`, query }),
    forTrack: (trackId: string, includeInherited = true) =>
      request<AssertionList>({
        method: "GET",
        path: `/api/v1/tracks/${trackId}/tags`,
        query: { includeInherited },
      }),
    replaceForTrack: (
      trackId: string,
      assertions: ReadonlyArray<{ tagId: string; value?: string | number | null }>,
    ) =>
      request<AssertionList>({
        method: "PUT",
        path: `/api/v1/tracks/${trackId}/tags`,
        body: { assertions },
      }),
    replaceForAlbum: (
      albumId: string,
      assertions: ReadonlyArray<{ tagId: string; value?: string | number | null }>,
    ) =>
      request<AssertionList>({
        method: "PUT",
        path: `/api/v1/albums/${albumId}/tags`,
        body: { assertions },
      }),
    replaceForArtist: (
      artistId: string,
      assertions: ReadonlyArray<{ tagId: string; value?: string | number | null }>,
    ) =>
      request<AssertionList>({
        method: "PUT",
        path: `/api/v1/artists/${artistId}/tags`,
        body: { assertions },
      }),
    forAlbum: (albumId: string, includeInherited = true) =>
      request<AssertionList>({
        method: "GET",
        path: `/api/v1/albums/${albumId}/tags`,
        query: { includeInherited },
      }),
    forArtist: (artistId: string, includeInherited = true) =>
      request<AssertionList>({
        method: "GET",
        path: `/api/v1/artists/${artistId}/tags`,
        query: { includeInherited },
      }),
    bulk: (body: {
      targets: ReadonlyArray<{ type: "track" | "album" | "artist"; id: string }>;
      add: ReadonlyArray<string>;
      remove: ReadonlyArray<string>;
    }) => request<Schemas["BulkTagResult"]>({ method: "POST", path: "/api/v1/tags/bulk", body }),
  };

  const playlists = {
    list: (query?: Query) =>
      request<PlaylistList>({ method: "GET", path: "/api/v1/playlists", query }),
    get: (playlistId: string) =>
      request<Playlist>({ method: "GET", path: `/api/v1/playlists/${playlistId}` }),
    create: (body: {
      name: string;
      description?: string | null;
      mode?: "manual" | "auto" | "hybrid";
      rule?: string | null;
      sortHint?: string;
      items?: ReadonlyArray<{ trackId: string; position?: number; origin?: string }>;
    }) => request<Playlist>({ method: "POST", path: "/api/v1/playlists", body }),
    update: (playlistId: string, body: Record<string, unknown>) =>
      request<Playlist>({ method: "PATCH", path: `/api/v1/playlists/${playlistId}`, body }),
    remove: (playlistId: string) =>
      request<void>({ method: "DELETE", path: `/api/v1/playlists/${playlistId}` }),
    items: (playlistId: string, query?: Query) =>
      request<PlaylistItemsList>({
        method: "GET",
        path: `/api/v1/playlists/${playlistId}/items`,
        query,
      }),
    removeItem: (playlistId: string, trackId: string) =>
      request<void>({
        method: "DELETE",
        path: `/api/v1/playlists/${playlistId}/items/${trackId}`,
      }),
    addItem: (
      playlistId: string,
      body: { trackId: string; position?: number; origin?: "manual" | "pin" | "exclusion" },
    ) =>
      request<PlaylistItemDetail>({
        method: "POST",
        path: `/api/v1/playlists/${playlistId}/items`,
        body,
      }),
    resolve: (playlistId: string) =>
      request<Schemas["PlaylistResolveResult"]>({
        method: "POST",
        path: `/api/v1/playlists/${playlistId}/resolve`,
      }),
    freeze: (playlistId: string) =>
      request<Playlist>({ method: "POST", path: `/api/v1/playlists/${playlistId}/freeze` }),
  };

  const views = {
    list: () => request<Schemas["SavedViewList"]>({ method: "GET", path: "/api/v1/views" }),
    create: (body: { name: string; query: string; sort?: string | null }) =>
      request<Schemas["SavedView"]>({ method: "POST", path: "/api/v1/views", body }),
    remove: (viewId: string) =>
      request<void>({ method: "DELETE", path: `/api/v1/views/${viewId}` }),
    run: (body: { query: string; limit?: number; offset?: number }) =>
      request<QueryResult>({ method: "POST", path: "/api/v1/query", body }),
  };

  const scrobbles = {
    create: (body: {
      trackId: string;
      playedAt: string;
      durationPlayedMs: number;
      source: "web" | "pwa" | "api";
    }) => request<Play>({ method: "POST", path: "/api/v1/scrobbles", body }),
    list: (query?: Query) =>
      request<Schemas["PlayList"]>({ method: "GET", path: "/api/v1/scrobbles", query }),
    settings: () =>
      request<ScrobblingStatus>({ method: "GET", path: "/api/v1/settings/scrobbling" }),
    updateSettings: (body: { enabled?: boolean; listenbrainzToken?: string | null }) =>
      request<ScrobblingStatus>({ method: "PATCH", path: "/api/v1/settings/scrobbling", body }),
    lastfmStart: () =>
      request<Schemas["LastfmStart"]>({ method: "POST", path: "/api/v1/lastfm/auth/start" }),
    lastfmFinish: (token: string) =>
      request<ScrobblingStatus>({
        method: "POST",
        path: "/api/v1/lastfm/auth/finish",
        body: { token },
      }),
    lastfmDisconnect: () => request<void>({ method: "DELETE", path: "/api/v1/lastfm/connection" }),
  };

  const discovery = {
    search: (query: { q: string; providers?: ReadonlyArray<string>; limit?: number }) =>
      request<Schemas["DiscoverResultList"]>({
        method: "GET",
        path: "/api/v1/discover/search",
        query,
      }),
  };

  const acquisition = {
    create: (body: { provider: string; providerId: string; query?: string | null }) =>
      request<{ requestId?: string; jobId?: string; trackId?: string; errorCode?: string }>({
        method: "POST",
        path: "/api/v1/acquisition/requests",
        body,
      }),
    list: (query?: Query) =>
      request<Schemas["AcquisitionRequestList"]>({
        method: "GET",
        path: "/api/v1/acquisition/requests",
        query,
      }),
    get: (requestId: string) =>
      request<AcquisitionRequest>({
        method: "GET",
        path: `/api/v1/acquisition/requests/${requestId}`,
      }),
    cancel: (requestId: string) =>
      request<AcquisitionRequest>({
        method: "POST",
        path: `/api/v1/acquisition/requests/${requestId}/cancel`,
      }),
  };

  const importApi = {
    ytmusic: (body: { headers?: Record<string, string>; takeoutPath?: string }) =>
      request<Schemas["ImportAccepted"]>({ method: "POST", path: "/api/v1/imports/ytmusic", body }),
    list: (query?: Query) =>
      request<Schemas["ImportList"]>({ method: "GET", path: "/api/v1/imports", query }),
    get: (importId: string) =>
      request<ImportReport>({ method: "GET", path: `/api/v1/imports/${importId}` }),
  };

  const plugins = {
    list: () => request<PluginListDto>({ method: "GET", path: "/api/v1/plugins" }),
    action: (pluginId: string, action: string, input: unknown = null) =>
      request<Schemas["PluginActionResult"]>({
        method: "POST",
        path: `/api/v1/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(action)}`,
        body: { input },
      }),
  };

  const jobs = {
    list: (query?: Query) =>
      request<Schemas["JobList"]>({ method: "GET", path: "/api/v1/jobs", query }),
    get: (jobId: string) => request<Job>({ method: "GET", path: `/api/v1/jobs/${jobId}` }),
  };

  const urls = {
    stream: (trackId: string, query?: { format?: string; maxBitrate?: number }) =>
      `${baseUrl}/api/v1/stream/${trackId}${queryString(query)}`,
    download: (trackId: string) => `${baseUrl}/api/v1/download/${trackId}`,
    cover: (kind: string, coverId: string) => `${baseUrl}/api/v1/cover/${kind}/${coverId}`,
    remoteStream: (provider: string, providerId: string) =>
      `${baseUrl}/api/v1/stream/remote/${provider}/${providerId}`,
  };

  const system = {
    health: () => request<Schemas["Health"]>({ method: "GET", path: "/health" }),
    version: () => request<Schemas["Version"]>({ method: "GET", path: "/version" }),
  };

  return {
    auth,
    library,
    tags,
    playlists,
    views,
    scrobbles,
    discovery,
    acquisition,
    importApi,
    plugins,
    jobs,
    urls,
    system,
  };
};

export type SonarClient = ReturnType<typeof createClient>;
