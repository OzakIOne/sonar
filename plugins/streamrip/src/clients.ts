import { Context, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientError, type QueryValue } from "./http-client.ts";
import {
  albumFromDeezer,
  albumFromQobuz,
  albumFromSoundcloud,
  albumFromTidal,
  albumFromTrackResp,
  albumTrackIds,
  playlistFromResp,
  searchResultsFromPages,
  trackFromResp,
} from "./metadata.ts";
import {
  createBasicDownloadable,
  createDeezerDownloadable,
  createQobuzDownloadable,
  createSoundcloudHlsDownloadable,
  createSoundcloudOriginalDownloadable,
  createTidalDownloadable,
  type Downloadable,
} from "./downloadable.ts";
import {
  getAppIdAndSecrets,
  getQobuzFormatId,
  getValidSecret,
  makeRequestSig,
} from "./qobuz-spoofer.ts";
import type {
  AlbumMetadata,
  MediaType,
  PlaylistMetadata,
  SearchResultItem,
  Source,
  StreamripConfig,
  TrackMetadata,
} from "./types.ts";

export class ClientError extends Schema.TaggedError<ClientError>()("ClientError", {
  source: Schema.String,
  message: Schema.String,
}) {}

export interface SourceClient {
  readonly source: Source;
  readonly maxQuality: number;
  readonly login: Effect.Effect<void, ClientError, HttpClient>;
  readonly isLoggedIn: Effect.Effect<boolean, never, HttpClient>;
  readonly getMetadata: (
    id: string,
    mediaType: MediaType,
  ) => Effect.Effect<unknown, ClientError, HttpClient>;
  readonly getAlbumMetadata: (id: string) => Effect.Effect<AlbumMetadata, ClientError, HttpClient>;
  readonly getTrackMetadata: (
    id: string,
    album?: AlbumMetadata,
  ) => Effect.Effect<TrackMetadata, ClientError, HttpClient>;
  readonly getPlaylistMetadata: (
    id: string,
  ) => Effect.Effect<PlaylistMetadata, ClientError, HttpClient>;
  readonly getAlbumTrackIds: (
    id: string,
  ) => Effect.Effect<ReadonlyArray<string>, ClientError, HttpClient>;
  readonly getArtistAlbumIds: (
    id: string,
  ) => Effect.Effect<ReadonlyArray<string>, ClientError, HttpClient>;
  readonly getLabelAlbumIds: (
    id: string,
  ) => Effect.Effect<ReadonlyArray<string>, ClientError, HttpClient>;
  readonly search: (
    mediaType: MediaType,
    query: string,
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<SearchResultItem>, ClientError, HttpClient>;
  readonly getDownloadable: (
    id: string,
    quality: number,
  ) => Effect.Effect<Downloadable, ClientError, HttpClient>;
  readonly resolveUrl: (
    url: string,
  ) => Effect.Effect<{ kind: string; id: string }, ClientError, HttpClient>;
}

const QOBUZ_BASE = "https://www.qobuz.com/api.json/0.2";
const QOBUZ_PAGE = 500;
const TIDAL_BASE = "https://api.tidalhifi.com/v1";
const TIDAL_AUTH_URL = "https://auth.tidal.com/v1/oauth2";
const DEEZER_API = "https://api.deezer.com";
const DEEZER_GATEWAY = "https://www.deezer.com/ajax/gw-light.php";
const SOUNDCLOUD_BASE = "https://api-v2.soundcloud.com";

const TIDAL_QUALITY_MAP: Record<number, string> = {
  0: "LOW",
  1: "HIGH",
  2: "LOSSLESS",
  3: "HI_RES",
};
const TIDAL_CLIENT_ID = Buffer.from("ZlgySnhkbW50WldLMGl4VA==", "base64").toString("latin1");
const TIDAL_CLIENT_SECRET = Buffer.from(
  "MU5tNUFmREFqeHJnSkZKYktOV0xlQXlLR1ZHbUlOdVhQUExIVlhBdnhBZz0=",
  "base64",
).toString("latin1");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asRecord = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

const asArray = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

const text = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";

const itemsOf = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  asArray(asRecord(value)["items"] ?? value).map((entry) => {
    const record = asRecord(entry);
    const item = record["item"];
    return item === undefined ? record : asRecord(item);
  });

const idsOf = (items: ReadonlyArray<Record<string, unknown>>): ReadonlyArray<string> =>
  items.map((item) => text(item["id"])).filter((id) => id.length > 0);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readJsonBody = (response: Response): Promise<unknown> => response.json();

interface CredentialCache {
  qobuzAppId: string;
  qobuzSecrets: ReadonlyArray<string>;
  qobuzSecret: string | null;
  tidalAccessToken: string;
  tidalTokenExpiry: number;
  deezerApiToken: string;
  deezerLicenseToken: string;
  soundcloudClientId: string;
  soundcloudAppVersion: string;
}

const credentialCache: CredentialCache = {
  qobuzAppId: "",
  qobuzSecrets: [],
  qobuzSecret: null,
  tidalAccessToken: "",
  tidalTokenExpiry: 0,
  deezerApiToken: "",
  deezerLicenseToken: "",
  soundcloudClientId: "",
  soundcloudAppVersion: "",
};

const makeQobuzClient = (config: StreamripConfig): SourceClient => {
  const directToken =
    config.qobuz !== undefined &&
    (config.qobuz.useAuthToken || config.qobuz.emailOrUserId.length === 0)
      ? config.qobuz.passwordOrToken
      : "";

  const session = {
    appId: config.qobuz?.appId || credentialCache.qobuzAppId,
    secrets: [
      ...(config.qobuz !== undefined && config.qobuz.secrets.length > 0
        ? config.qobuz.secrets
        : credentialCache.qobuzSecrets),
    ],
    token: directToken,
    secret: credentialCache.qobuzSecret,
  };

  const fail = (message: string): ClientError => new ClientError({ source: "qobuz", message });

  const request = (
    path: string,
    query?: Record<string, QueryValue>,
  ): Effect.Effect<Record<string, unknown>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      if (config.qobuz === undefined) {
        return yield* Effect.fail(fail("No Qobuz credentials configured"));
      }
      if (session.appId.length === 0 || session.secrets.length === 0) {
        yield* ensureAppId;
      }
      yield* login;
      const client = yield* HttpClient;
      const headers: Record<string, string> = { "X-App-Id": session.appId };
      if (session.token.length > 0) headers["X-User-Auth-Token"] = session.token;
      const body = yield* client
        .getJsonValue(`${QOBUZ_BASE}/${path}`, {
          headers,
          ...(query === undefined ? {} : { query }),
        })
        .pipe(Effect.mapError((error) => fail(error.message)));
      return asRecord(body);
    });

  const ensureAppId: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.appId.length > 0 && session.secrets.length > 0) return;
    const spoofed = yield* getAppIdAndSecrets.pipe(
      Effect.mapError((error) => fail(messageOf(error))),
    );
    session.appId = spoofed.appId;
    session.secrets = [...spoofed.secrets];
    credentialCache.qobuzAppId = spoofed.appId;
    credentialCache.qobuzSecrets = [...spoofed.secrets];
  });

  const ensureSecret: Effect.Effect<string, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.secret !== null) return session.secret;
    yield* ensureAppId;
    const secret = yield* getValidSecret(session.secrets, {
      appId: session.appId,
      userAuthToken: session.token,
    }).pipe(Effect.mapError((error) => fail(messageOf(error))));
    session.secret = secret;
    credentialCache.qobuzSecret = secret;
    return secret;
  });

  const loginMessage = (status: number, message: string): string => {
    if (status === 401) return "Invalid Qobuz credentials";
    if (status === 400) return "Invalid Qobuz app id";
    return message;
  };

  const login: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.token.length > 0) return;
    const credentials = config.qobuz;
    if (credentials === undefined) {
      return yield* Effect.fail(fail("No Qobuz credentials configured"));
    }
    if (credentials.emailOrUserId.length === 0 || credentials.passwordOrToken.length === 0) {
      return yield* Effect.fail(fail("Qobuz login requires emailOrUserId and passwordOrToken"));
    }
    yield* ensureAppId;
    const client = yield* HttpClient;
    const query = credentials.useAuthToken
      ? {
          user_id: credentials.emailOrUserId,
          user_auth_token: credentials.passwordOrToken,
          app_id: session.appId,
        }
      : {
          email: credentials.emailOrUserId,
          password: credentials.passwordOrToken,
          app_id: session.appId,
        };
    const response = yield* client
      .get(`${QOBUZ_BASE}/user/login`, { headers: { "X-App-Id": session.appId }, query })
      .pipe(Effect.mapError((error) => fail(loginMessage(error.status, error.message))));
    const raw = yield* Effect.tryPromise({
      try: () => readJsonBody(response),
      catch: (error) => fail(messageOf(error)),
    });
    const body = asRecord(raw);
    const parameters = asArray(asRecord(asRecord(body["user"])["credential"])["parameters"]);
    if (parameters.length === 0) {
      return yield* Effect.fail(fail("Qobuz free accounts cannot download tracks"));
    }
    const token = text(body["user_auth_token"]);
    if (token.length === 0) {
      return yield* Effect.fail(fail("Qobuz did not return a user auth token"));
    }
    session.token = token;
    yield* ensureSecret;
  });

  const albumPages = (
    path: string,
    idField: string,
    id: string,
  ): Effect.Effect<ReadonlyArray<string>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const first = yield* request(path, {
        [idField]: id,
        extra: "albums",
        limit: QOBUZ_PAGE,
        offset: 0,
      });
      const collection = asRecord(first["albums"]);
      const items = [...itemsOf(collection)];
      const total = Number(collection["total"] ?? items.length);
      const offsets: Array<number> = [];
      for (let offset = QOBUZ_PAGE; offset < total; offset += QOBUZ_PAGE) offsets.push(offset);
      if (offsets.length > 0) {
        const pages = yield* Effect.forEach(
          offsets,
          (offset) => request(path, { [idField]: id, extra: "albums", limit: QOBUZ_PAGE, offset }),
          { concurrency: 3 },
        );
        for (const page of pages) {
          items.push(...itemsOf(asRecord(page["albums"])));
        }
      }
      return idsOf(items);
    });

  return {
    source: "qobuz",
    maxQuality: 4,
    login,
    isLoggedIn: login.pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    ),
    getMetadata: (id, mediaType) =>
      request(`${mediaType}/get`, {
        [`${mediaType}_id`]: id,
        limit: QOBUZ_PAGE,
        extra:
          mediaType === "artist" || mediaType === "label"
            ? "albums"
            : mediaType === "playlist"
              ? "tracks"
              : "",
      }),
    getAlbumMetadata: (id) =>
      request("album/get", { album_id: id, limit: QOBUZ_PAGE, offset: 0 }).pipe(
        Effect.map((response) => albumFromQobuz(response)),
      ),
    getTrackMetadata: (id, album) =>
      Effect.gen(function* () {
        const response = yield* request("track/get", { track_id: id });
        const albumMeta = album ?? albumFromTrackResp(response, "qobuz");
        const track = trackFromResp(albumMeta, "qobuz", response);
        if (track === null) {
          return yield* Effect.fail(fail(`Track ${id} not streamable`));
        }
        return track;
      }),
    getPlaylistMetadata: (id) =>
      Effect.gen(function* () {
        const first = yield* request("playlist/get", {
          playlist_id: id,
          extra: "tracks",
          limit: QOBUZ_PAGE,
          offset: 0,
        });
        const tracks = asRecord(first["tracks"]);
        const items = [...itemsOf(tracks)];
        const total = Number(first["tracks_count"] ?? tracks["total"] ?? items.length);
        const offsets: Array<number> = [];
        for (let offset = QOBUZ_PAGE; offset < total; offset += QOBUZ_PAGE) offsets.push(offset);
        if (offsets.length > 0) {
          const pages = yield* Effect.forEach(
            offsets,
            (offset) =>
              request("playlist/get", {
                playlist_id: id,
                extra: "tracks",
                limit: QOBUZ_PAGE,
                offset,
              }),
            { concurrency: 3 },
          );
          for (const page of pages) items.push(...itemsOf(asRecord(page["tracks"])));
        }
        return playlistFromResp("qobuz", id, { ...first, tracks: { items } });
      }),
    getAlbumTrackIds: (id) =>
      request("album/get", { album_id: id, limit: QOBUZ_PAGE, offset: 0 }).pipe(
        Effect.map((response) => albumTrackIds("qobuz", response)),
      ),
    getArtistAlbumIds: (id) => albumPages("artist/get", "artist_id", id),
    getLabelAlbumIds: (id) => albumPages("label/get", "label_id", id),
    search: (mediaType, query, limit = QOBUZ_PAGE) =>
      Effect.gen(function* () {
        const first = yield* request(`${mediaType}/search`, { query, limit, offset: 0 });
        const collection = asRecord(first[`${mediaType}s`]);
        const items = [...itemsOf(collection)];
        const available = Number(collection["total"] ?? items.length);
        const total = limit < available ? limit : available;
        const offsets: Array<number> = [];
        for (let offset = QOBUZ_PAGE; offset < total; offset += QOBUZ_PAGE) offsets.push(offset);
        if (offsets.length > 0) {
          const pages = yield* Effect.forEach(
            offsets,
            (offset) => request(`${mediaType}/search`, { query, limit: QOBUZ_PAGE, offset }),
            { concurrency: 3 },
          );
          for (const page of pages) items.push(...itemsOf(asRecord(page[`${mediaType}s`])));
        }
        return searchResultsFromPages("qobuz", mediaType, [
          { [`${mediaType}s`]: { items: items.slice(0, total) } },
        ]);
      }),
    getDownloadable: (id, quality) =>
      Effect.gen(function* () {
        const secret = yield* ensureSecret;
        const formatId = getQobuzFormatId(quality);
        const timestamp = Math.floor(Date.now() / 1000);
        const signature = makeRequestSig(id, formatId, timestamp, secret);
        const response = yield* request("track/getFileUrl", {
          track_id: id,
          format_id: formatId,
          intent: "stream",
          request_ts: timestamp,
          request_sig: signature,
        });
        const url = response["url"];
        if (typeof url !== "string") {
          const restrictions = asArray(response["restrictions"]).map(asRecord);
          const code = text(restrictions[0]?.["code"]);
          return yield* Effect.fail(
            fail(code.length > 0 ? `Restricted: ${code}` : "No download URL"),
          );
        }
        return createQobuzDownloadable(url, quality >= 2 ? "flac" : "mp3");
      }),
    resolveUrl: () => Effect.fail(fail("resolveUrl not supported for qobuz")),
  };
};

const makeTidalClient = (config: StreamripConfig): SourceClient => {
  const session = {
    accessToken: credentialCache.tidalAccessToken || (config.tidal?.accessToken ?? ""),
    expiresAt: credentialCache.tidalTokenExpiry || Number(config.tidal?.tokenExpiry ?? 0),
    countryCode: config.tidal?.countryCode ?? "US",
  };

  const fail = (message: string): ClientError => new ClientError({ source: "tidal", message });

  const refresh: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (config.tidal === undefined) {
      return yield* Effect.fail(fail("No Tidal credentials"));
    }
    const client = yield* HttpClient;
    const response = yield* client
      .postForm(
        `${TIDAL_AUTH_URL}/token`,
        {
          client_id: TIDAL_CLIENT_ID,
          refresh_token: config.tidal.refreshToken,
          grant_type: "refresh_token",
          scope: "r_usr+w_usr+w_sub",
        },
        {
          Authorization: `Basic ${Buffer.from(`${TIDAL_CLIENT_ID}:${TIDAL_CLIENT_SECRET}`).toString("base64")}`,
        },
      )
      .pipe(Effect.mapError((error) => fail(`Token refresh failed: ${error.message}`)));
    const body = yield* Effect.tryPromise({
      try: () => readJsonBody(response),
      catch: (error) => fail(`Token refresh failed: ${messageOf(error)}`),
    });
    const record = asRecord(body);
    const accessToken = record["access_token"];
    if (typeof accessToken !== "string") {
      return yield* Effect.fail(fail("No access_token in refresh response"));
    }
    session.accessToken = accessToken;
    session.expiresAt = Number(record["expires_in"] ?? 0) + Math.floor(Date.now() / 1000);
    credentialCache.tidalAccessToken = session.accessToken;
    credentialCache.tidalTokenExpiry = session.expiresAt;
  });

  const ensureToken: Effect.Effect<string, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.accessToken.length === 0 || session.expiresAt - Date.now() / 1000 < 86_400) {
      yield* refresh;
    }
    return session.accessToken;
  });

  const sessionChecked = { done: false };

  const ensureSession: Effect.Effect<string, ClientError, HttpClient> = Effect.gen(function* () {
    const token = yield* ensureToken;
    if (sessionChecked.done) return token;
    const credentials = config.tidal;
    if (credentials === undefined) {
      return yield* Effect.fail(fail("No Tidal credentials"));
    }
    const client = yield* HttpClient;
    const body = yield* client
      .getJsonValue("https://api.tidal.com/v1/sessions", {
        headers: { Authorization: `Bearer ${token}` },
      })
      .pipe(Effect.mapError((error) => fail(`Tidal session check failed: ${error.message}`)));
    const record = asRecord(body);
    const status = record["status"];
    if (typeof status === "number" && status !== 200) {
      return yield* Effect.fail(fail(`Tidal login failed with status ${status}`));
    }
    const userId = text(record["userId"]);
    const expectedUserId = text(credentials.userId);
    if (expectedUserId.length > 0 && userId !== expectedUserId) {
      return yield* Effect.fail(
        fail(
          `Tidal user id mismatch: the response carries ${userId}, the config ${expectedUserId}`,
        ),
      );
    }
    const countryCode = text(record["countryCode"]);
    if (countryCode.length > 0) session.countryCode = countryCode;
    sessionChecked.done = true;
    return token;
  });

  const request = (
    path: string,
    query?: Record<string, QueryValue>,
  ): Effect.Effect<Record<string, unknown>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      if (config.tidal === undefined) {
        return yield* Effect.fail(fail("No Tidal credentials"));
      }
      const token = yield* ensureSession;
      const client = yield* HttpClient;
      const body = yield* client
        .getJsonValue(`${TIDAL_BASE}/${path}`, {
          headers: { Authorization: `Bearer ${token}` },
          query: { countryCode: session.countryCode, ...query },
        })
        .pipe(Effect.mapError((error) => fail(error.message)));
      return asRecord(body);
    });

  const collectItems = (
    path: string,
    query?: Record<string, QueryValue>,
  ): Effect.Effect<ReadonlyArray<Record<string, unknown>>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const first = yield* request(path, { ...query, limit: 100, offset: 0 });
      const items = [...itemsOf(first)];
      const total = Number(
        first["totalNumberOfItems"] ?? first["numberOfTracks"] ?? first["total"] ?? items.length,
      );
      let offset = 100;
      while (items.length < total && offset <= 5_000) {
        const page = yield* request(path, { ...query, limit: 100, offset });
        const pageItems = itemsOf(page);
        if (pageItems.length === 0) break;
        items.push(...pageItems);
        offset += 100;
      }
      return items;
    });

  const unsyncedLyrics = config.conversion.enabled && config.conversion.codec === "mp3";

  const chosenLyrics = (plain: string, synced: string): string | null => {
    const chosen = unsyncedLyrics || synced.length === 0 ? plain : synced;
    return chosen.length > 0 ? chosen : null;
  };

  const lyrics = (id: string): Effect.Effect<string | null, never, HttpClient> =>
    Effect.gen(function* () {
      const token = yield* ensureSession;
      const client = yield* HttpClient;
      const body = yield* client.getJsonValue(`https://tidal.com/v1/tracks/${id}/lyrics`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const response = asRecord(body);
      return chosenLyrics(text(response["lyrics"]), text(response["subtitles"]));
    }).pipe(Effect.catch(() => Effect.succeed(null)));

  const parseManifest = (encoded: string): Record<string, unknown> | null => {
    try {
      return asRecord(JSON.parse(Buffer.from(encoded, "base64").toString("utf-8")));
    } catch {
      return null;
    }
  };

  const attemptDownloadable = (
    id: string,
    quality: number,
  ): Effect.Effect<Downloadable | null, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const response = yield* request(`tracks/${id}/playbackinfopostpaywall`, {
        audioquality: TIDAL_QUALITY_MAP[quality] ?? "LOSSLESS",
        playbackmode: "STREAM",
        assetpresentation: "FULL",
      });
      const encoded = response["manifest"];
      if (typeof encoded !== "string") {
        const userMessage = text(response["userMessage"]);
        return yield* Effect.fail(
          fail(userMessage.length > 0 ? userMessage : `No playback manifest for track ${id}`),
        );
      }
      const manifest = parseManifest(encoded);
      if (manifest === null) return null;
      const url = asArray(manifest["urls"])[0];
      if (typeof url !== "string") {
        return yield* Effect.fail(fail(`No playback URL for track ${id}`));
      }
      const encryptionKey =
        manifest["encryptionType"] === "NONE" ? null : text(manifest["keyId"]) || null;
      const codec = text(manifest["codecs"]).toLowerCase();
      const extension = codec === "flac" || codec === "mqa" ? "flac" : "m4a";
      return createTidalDownloadable(url, extension, encryptionKey, id);
    });

  return {
    source: "tidal",
    maxQuality: 3,
    login: ensureSession.pipe(Effect.asVoid),
    isLoggedIn: ensureSession.pipe(
      Effect.map(() => true),
      Effect.catch(() => Effect.succeed(false)),
    ),
    getMetadata: (id, mediaType) =>
      Effect.gen(function* () {
        const response = yield* request(`${mediaType}s/${id}`);
        if (mediaType === "album" || mediaType === "playlist") {
          response["tracks"] = yield* collectItems(`${mediaType}s/${id}/items`);
        }
        if (mediaType === "artist") {
          response["albums"] = yield* collectItems(`artists/${id}/albums`);
        }
        return response;
      }),
    getAlbumMetadata: (id) =>
      request(`albums/${id}`).pipe(
        Effect.flatMap((response) => {
          const album = albumFromTidal(response);
          return album === null
            ? Effect.fail(fail(`Album ${id} is not available to stream`))
            : Effect.succeed(album);
        }),
      ),
    getTrackMetadata: (id, album) =>
      Effect.gen(function* () {
        const response = yield* request(`tracks/${id}`);
        const albumMeta = album ?? albumFromTrackResp(response, "tidal");
        const track = trackFromResp(albumMeta, "tidal", response);
        if (track === null) {
          return yield* Effect.fail(fail(`Track ${id} not available`));
        }
        return { ...track, lyrics: yield* lyrics(id) };
      }),
    getPlaylistMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* request(`playlists/${id}`);
        response["tracks"] = yield* collectItems(`playlists/${id}/items`);
        return playlistFromResp("tidal", id, response);
      }),
    getAlbumTrackIds: (id) => collectItems(`albums/${id}/items`).pipe(Effect.map(idsOf)),
    getArtistAlbumIds: (id) =>
      Effect.gen(function* () {
        const albums = yield* collectItems(`artists/${id}/albums`);
        const singles = yield* collectItems(`artists/${id}/albums`, {
          filter: "EPSANDSINGLES",
        });
        return idsOf([...albums, ...singles]).filter(
          (albumId, index, all) => all.indexOf(albumId) === index,
        );
      }),
    getLabelAlbumIds: () => Effect.fail(fail("Labels are only available on Qobuz")),
    search: (mediaType, query, limit = 300) =>
      request(`search/${mediaType}s`, { query, limit: Math.min(limit, 300) }).pipe(
        Effect.map((response) => searchResultsFromPages("tidal", mediaType, [response])),
      ),
    getDownloadable: (id, quality) =>
      Effect.gen(function* () {
        const floor = config.lowerQualityIfNotAvailable ? 0 : quality;
        for (let attempt = quality; attempt >= floor; attempt -= 1) {
          const downloadable = yield* attemptDownloadable(id, attempt);
          if (downloadable !== null) return downloadable;
        }
        return yield* Effect.fail(fail(`No streamable manifest for track ${id}`));
      }),
    resolveUrl: () => Effect.fail(fail("resolveUrl not supported for tidal")),
  };
};

const makeDeezerClient = (config: StreamripConfig): SourceClient => {
  const session = {
    arl: config.deezer?.arl ?? "",
    apiToken: credentialCache.deezerApiToken,
    licenseToken: credentialCache.deezerLicenseToken,
  };

  const fail = (message: string): ClientError => new ClientError({ source: "deezer", message });

  const authenticated = (): Effect.Effect<Record<string, string>, ClientError> =>
    config.deezer === undefined || session.arl.length === 0
      ? Effect.fail(fail("No Deezer ARL cookie configured"))
      : Effect.succeed({ Cookie: `arl=${session.arl}` });

  const login: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    const headers = yield* authenticated();
    const client = yield* HttpClient;
    const body = yield* client
      .getJsonValue(DEEZER_GATEWAY, {
        headers,
        query: {
          method: "deezer.getUserData",
          input: 3,
          api_version: "1.0",
          api_token: session.apiToken,
        },
      })
      .pipe(Effect.mapError((error) => fail(error.message)));
    const results = asRecord(asRecord(body)["results"]);
    const user = asRecord(results["USER"]);
    if (user["USER_ID"] === undefined) {
      return yield* Effect.fail(fail("Deezer rejected the ARL cookie"));
    }
    session.apiToken = text(results["checkForm"]);
    session.licenseToken = text(asRecord(user["OPTIONS"])["license_token"]);
    credentialCache.deezerApiToken = session.apiToken;
    credentialCache.deezerLicenseToken = session.licenseToken;
  });

  const ensureSession: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.apiToken.length > 0) return;
    yield* login;
  });

  const request = (
    path: string,
    query?: Record<string, QueryValue>,
  ): Effect.Effect<Record<string, unknown>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const headers = yield* authenticated();
      const client = yield* HttpClient;
      const body = yield* client
        .getJsonValue(`${DEEZER_API}/${path}`, {
          headers,
          ...(query === undefined ? {} : { query }),
        })
        .pipe(Effect.mapError((error) => fail(error.message)));
      return asRecord(body);
    });

  const resolveDownloadable = (
    id: string,
    quality: number,
    allowFallback: boolean,
  ): Effect.Effect<Downloadable, ClientError, HttpClient> =>
    Effect.gen(function* () {
      yield* ensureSession;
      const headers = yield* authenticated();
      const client = yield* HttpClient;
      const gateway = yield* client
        .getJsonValue(DEEZER_GATEWAY, {
          headers,
          query: {
            method: "deezer.getTrack",
            input: 3,
            api_version: "1.0",
            api_token: session.apiToken,
            track_id: id,
          },
        })
        .pipe(Effect.mapError((error) => fail(error.message)));
      const result = asRecord(asRecord(gateway)["results"]);
      const trackToken = result["TRACK_TOKEN"];
      const sizes = [
        Number(result["FILESIZE_MP3_128"] ?? 0),
        Number(result["FILESIZE_MP3_320"] ?? 0),
        Number(result["FILESIZE_FLAC"] ?? 0),
      ];
      const fallback = asRecord(result["FALLBACK"])["SNG_ID"];
      const fallbackId =
        typeof fallback === "number" || typeof fallback === "string" ? text(fallback) : "";

      if (typeof trackToken !== "string" || sizes.every((size) => size === 0)) {
        if (allowFallback && fallbackId.length > 0 && fallbackId !== id) {
          return yield* resolveDownloadable(fallbackId, quality, false);
        }
        return yield* Effect.fail(fail(`No streamable format for track ${id}`));
      }

      const formats = [
        { quality: 0, format: "MP3_128", size: sizes[0] ?? 0 },
        { quality: 1, format: "MP3_320", size: sizes[1] ?? 0 },
        { quality: 2, format: "FLAC", size: sizes[2] ?? 0 },
      ].filter((entry) => entry.size > 0);
      const highest = formats[formats.length - 1];
      if (highest === undefined) {
        return yield* Effect.fail(fail(`No streamable format for track ${id}`));
      }
      const chosen = formats.filter((entry) => entry.quality <= quality).pop() ?? formats[0];
      if (chosen === undefined) {
        return yield* Effect.fail(fail(`No streamable format for track ${id}`));
      }
      if (chosen.quality < quality && !config.lowerQualityIfNotAvailable) {
        return yield* Effect.fail(
          fail(`The requested quality ${quality} is not available and fallback is disabled`),
        );
      }

      const license = yield* client
        .postJsonValue(
          "https://media.deezer.com/v1/get_url",
          {
            license_token: session.licenseToken,
            media: [
              { type: "FULL", formats: [{ cipher: "BF_CBC_STRIPE", format: chosen.format }] },
            ],
            track_tokens: [trackToken],
          },
          { headers },
        )
        .pipe(Effect.mapError((error) => fail(error.message)));
      const data = asRecord(license)["data"];
      const entry = asRecord(asArray(data)[0]);
      const errors = asArray(entry["errors"]).map(asRecord);
      if (errors.length > 0) {
        return yield* Effect.fail(
          fail(text(errors[0]?.["message"]) || "Deezer refused the license"),
        );
      }
      const source = asRecord(asArray(asRecord(asArray(entry["media"])[0])["sources"])[0]);
      const url = source["url"];
      if (typeof url !== "string") {
        return yield* Effect.fail(fail("No download URL"));
      }
      return createDeezerDownloadable(url, {
        quality: chosen.quality,
        qualityToSize: sizes,
        id,
      });
    });

  const albumMetadataForTrack = (
    trackResponse: Record<string, unknown>,
  ): Effect.Effect<AlbumMetadata, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const albumId = text(asRecord(trackResponse["album"])["id"]);
      if (albumId.length === 0) return albumFromTrackResp(trackResponse, "deezer");
      const albumResponse = yield* request(`album/${albumId}`);
      const tracksResponse = yield* request(`album/${albumId}/tracks`);
      const tracks = asArray(tracksResponse["data"]);
      return albumFromDeezer({ ...albumResponse, tracks: { data: tracks } });
    });

  return {
    source: "deezer",
    maxQuality: 2,
    login: login.pipe(Effect.asVoid),
    isLoggedIn: login.pipe(
      Effect.map(() => true),
      Effect.catch(() => Effect.succeed(false)),
    ),
    getMetadata: (id, mediaType) => request(`${mediaType}/${id}`),
    getAlbumMetadata: (id) =>
      request(`album/${id}`).pipe(Effect.map((response) => albumFromDeezer(response))),
    getTrackMetadata: (id, album) =>
      Effect.gen(function* () {
        const response = yield* request(`track/${id}`);
        const albumMeta = album ?? (yield* albumMetadataForTrack(response));
        const track = trackFromResp(albumMeta, "deezer", response);
        if (track === null) {
          return yield* Effect.fail(fail(`Track ${id} not available`));
        }
        return track;
      }),
    getPlaylistMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* request(`playlist/${id}`);
        const tracks = yield* request(`playlist/${id}/tracks`, { limit: 500 });
        return playlistFromResp("deezer", id, {
          ...response,
          tracks: { data: asArray(tracks["data"]) },
        });
      }),
    getAlbumTrackIds: (id) =>
      request(`album/${id}/tracks`, { limit: 500 }).pipe(
        Effect.map((response) => albumTrackIds("deezer", { tracks: response })),
      ),
    getArtistAlbumIds: (id) =>
      request(`artist/${id}/albums`, { limit: 500 }).pipe(
        Effect.map((response) => idsOf(asArray(asRecord(response)["data"]).map(asRecord))),
      ),
    getLabelAlbumIds: () => Effect.fail(fail("Labels are only available on Qobuz")),
    search: (mediaType, query, limit = 500) =>
      request(`search/${mediaType}`, { q: query, limit }).pipe(
        Effect.map((response) => searchResultsFromPages("deezer", mediaType, [response])),
      ),
    getDownloadable: (id, quality) => resolveDownloadable(id, quality, true),
    resolveUrl: (url) =>
      Effect.flatMap(HttpClient, (client) =>
        client.getText(url).pipe(
          Effect.flatMap((html) => {
            const match =
              /https:\/\/www\.deezer\.com\/[a-z]{2}\/(album|artist|playlist|track)\/(\d+)/.exec(
                html,
              );
            if (match === null) {
              return Effect.fail(fail("Could not resolve dynamic link"));
            }
            return Effect.succeed({ kind: match[1] ?? "track", id: match[2] ?? "" });
          }),
          Effect.mapError((error) =>
            error instanceof ClientError ? error : fail(messageOf(error)),
          ),
        ),
      ),
  };
};

const SOUNDCLOUD_NON_STREAMABLE = "_non_streamable";
const SOUNDCLOUD_ORIGINAL_DOWNLOAD = "_original_download";

const getCustomSoundcloudId = (response: Record<string, unknown>): string => {
  const itemId = text(response["id"]);
  if (response["streamable"] !== true || response["policy"] === "BLOCK") {
    return `${itemId}|${SOUNDCLOUD_NON_STREAMABLE}`;
  }
  if (response["downloadable"] === true && response["has_downloads_left"] === true) {
    return `${itemId}|${SOUNDCLOUD_ORIGINAL_DOWNLOAD}`;
  }
  const media = asRecord(response["media"]);
  const transcodings = asArray(media["transcodings"]).map(asRecord);
  const format = (entry: Record<string, unknown>) => asRecord(entry["format"]);
  const chosen =
    transcodings.find((entry) => {
      const info = format(entry);
      return info["protocol"] === "hls" && info["mime_type"] === "audio/mpeg";
    }) ?? transcodings.find((entry) => format(entry)["protocol"] === "progressive");
  const url = chosen?.["url"];
  return typeof url === "string" ? `${itemId}|${url}` : `${itemId}|${SOUNDCLOUD_NON_STREAMABLE}`;
};

const refreshSoundcloudTokens = Effect.gen(function* () {
  const client = yield* HttpClient;
  const fail = (message: string): ClientError => new ClientError({ source: "soundcloud", message });
  const page = yield* client
    .getText("https://soundcloud.com/")
    .pipe(Effect.mapError((error) => fail(`Failed to fetch soundcloud.com: ${error.message}`)));
  const scripts = [...page.matchAll(/<script\s+crossorigin\s+src="([^"]+)"/g)];
  const scriptUrl = scripts[scripts.length - 1]?.[1];
  if (scriptUrl === undefined) {
    return yield* Effect.fail(fail("Could not find client_id script URL"));
  }
  const appVersion = /<script>window\.__sc_version="(\d+)"<\/script>/.exec(page)?.[1];
  if (appVersion === undefined) {
    return yield* Effect.fail(fail("Could not find app version"));
  }
  const script = yield* client
    .getText(scriptUrl)
    .pipe(Effect.mapError((error) => fail(`Failed to fetch script: ${error.message}`)));
  const clientId = /client_id:\s*"(\w+)"/.exec(script)?.[1];
  if (clientId === undefined) {
    return yield* Effect.fail(fail("Could not find client_id in script"));
  }
  return { clientId, appVersion };
});

const makeSoundcloudClient = (config: StreamripConfig): SourceClient => {
  const session = {
    clientId: config.soundcloud?.clientId || credentialCache.soundcloudClientId,
    appVersion: config.soundcloud?.appVersion || credentialCache.soundcloudAppVersion,
  };

  const fail = (message: string): ClientError => new ClientError({ source: "soundcloud", message });

  const authenticate: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.clientId.length > 0 && session.appVersion.length > 0) return;
    const refreshed = yield* refreshSoundcloudTokens;
    session.clientId = refreshed.clientId;
    session.appVersion = refreshed.appVersion;
    credentialCache.soundcloudClientId = session.clientId;
    credentialCache.soundcloudAppVersion = session.appVersion;
  });

  const fetchRaw = (
    path: string,
    query: Record<string, string>,
  ): Effect.Effect<unknown, ClientError | HttpClientError, HttpClient> =>
    Effect.gen(function* () {
      yield* authenticate;
      const client = yield* HttpClient;
      const url = path.startsWith("http") ? path : `${SOUNDCLOUD_BASE}/${path}`;
      return yield* client.getJsonValue(url, {
        query: {
          client_id: session.clientId,
          app_version: session.appVersion,
          app_locale: "en",
          ...query,
        },
      });
    });

  const request = (
    path: string,
    query: Record<string, string> = {},
  ): Effect.Effect<Record<string, unknown>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const body = yield* fetchRaw(path, query).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            if (error instanceof ClientError) return yield* Effect.fail(error);
            if (error.status !== 401) return yield* Effect.fail(fail(error.message));
            const refreshed = yield* refreshSoundcloudTokens;
            session.clientId = refreshed.clientId;
            session.appVersion = refreshed.appVersion;
            credentialCache.soundcloudClientId = session.clientId;
            credentialCache.soundcloudAppVersion = session.appVersion;
            return yield* fetchRaw(path, query).pipe(
              Effect.mapError((retryError) => fail(retryError.message)),
            );
          }),
        ),
      );
      return asRecord(body);
    });

  const hydratePlaylist = (
    response: Record<string, unknown>,
  ): Effect.Effect<void, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const tracks = asArray(response["tracks"]).map(asRecord);
      if (tracks.length === 0) return;
      const pending = tracks
        .filter((track) => track["media"] === undefined)
        .map((track) => text(track["id"]))
        .filter((id) => id.length > 0);
      const batches: Array<ReadonlyArray<string>> = [];
      for (let index = 0; index < pending.length; index += 50) {
        batches.push(pending.slice(index, index + 50));
      }
      const fetched = yield* Effect.forEach(
        batches,
        (ids) =>
          request("tracks", { ids: ids.join(",") }).pipe(Effect.catch(() => Effect.succeed({}))),
        { concurrency: 2 },
      );
      const byId = new Map<string, Record<string, unknown>>();
      for (const page of fetched) {
        for (const entry of asArray(page).map(asRecord)) {
          byId.set(text(entry["id"]), entry);
        }
      }
      for (const track of tracks) {
        const replacement = byId.get(text(track["id"]));
        if (replacement !== undefined) Object.assign(track, replacement);
        track["id"] = getCustomSoundcloudId(track);
      }
    });

  const originalDownloadable = (
    itemId: string,
  ): Effect.Effect<Downloadable, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const response = yield* request(`tracks/${itemId}/download`);
      const redirect = response["redirectUri"];
      if (typeof redirect !== "string") {
        return yield* Effect.fail(fail("No redirect URI"));
      }
      return createSoundcloudOriginalDownloadable(redirect);
    });

  const transcodingDownloadable = (
    track: Record<string, unknown>,
  ): Effect.Effect<Downloadable, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const chosen = (() => {
        const media = asRecord(track["media"]);
        const transcodings = asArray(media["transcodings"]).map(asRecord);
        const format = (entry: Record<string, unknown>) => asRecord(entry["format"]);
        return (
          transcodings.find((entry) => {
            const info = format(entry);
            return info["protocol"] === "hls" && info["mime_type"] === "audio/mpeg";
          }) ??
          transcodings.find((entry) => format(entry)["protocol"] === "progressive") ??
          transcodings[0]
        );
      })();
      const transcodingUrl = chosen?.["url"];
      if (typeof transcodingUrl !== "string") {
        return yield* Effect.fail(fail("No stream URL"));
      }
      const stream = yield* request(transcodingUrl);
      const url = stream["url"];
      if (typeof url !== "string") {
        return yield* Effect.fail(fail("No final stream URL"));
      }
      return url.includes("m3u8")
        ? createSoundcloudHlsDownloadable(url)
        : createBasicDownloadable(url, "mp3", "soundcloud");
    });

  return {
    source: "soundcloud",
    maxQuality: 0,
    login: authenticate,
    isLoggedIn: authenticate.pipe(
      Effect.map(() => true),
      Effect.catch(() => Effect.succeed(false)),
    ),
    getMetadata: (id, mediaType) =>
      Effect.gen(function* () {
        const itemId = text(id.split("|")[0]);
        const response = yield* request(`${mediaType}s/${itemId}`);
        if (mediaType === "track") response["id"] = getCustomSoundcloudId(response);
        return response;
      }),
    getAlbumMetadata: (id) =>
      request(`playlists/${id}`).pipe(Effect.map((response) => albumFromSoundcloud(response))),
    getTrackMetadata: (id) =>
      Effect.gen(function* () {
        const itemId = text(id.split("|")[0]);
        const response = yield* request(`tracks/${itemId}`);
        const track = trackFromResp(albumFromSoundcloud(response), "soundcloud", response);
        if (track === null) {
          return yield* Effect.fail(fail(`Track ${id} not available`));
        }
        return track;
      }),
    getPlaylistMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* request(`playlists/${id}`);
        yield* hydratePlaylist(response);
        return playlistFromResp("soundcloud", id, response);
      }),
    getAlbumTrackIds: () => Effect.fail(fail("SoundCloud has no albums")),
    getArtistAlbumIds: () => Effect.fail(fail("SoundCloud has no artist discographies")),
    getLabelAlbumIds: () => Effect.fail(fail("Labels are only available on Qobuz")),
    search: (mediaType, query, limit = 50) =>
      request(`search/${mediaType === "artist" ? "users" : `${mediaType}s`}`, {
        q: query,
        limit: String(limit),
        linked_partitioning: "1",
      }).pipe(
        Effect.map((response) => {
          const collection = asArray(response["collection"]).map(asRecord);
          const mapped =
            mediaType === "track"
              ? collection.map((item) => ({ ...item, id: getCustomSoundcloudId(item) }))
              : collection;
          return searchResultsFromPages("soundcloud", mediaType, mapped);
        }),
      ),
    getDownloadable: (id) =>
      Effect.gen(function* () {
        const [rawId = "", downloadInfo = ""] = id.split("|");
        if (downloadInfo === SOUNDCLOUD_NON_STREAMABLE) {
          return yield* Effect.fail(fail("Track is non-streamable"));
        }
        if (downloadInfo === SOUNDCLOUD_ORIGINAL_DOWNLOAD) {
          return yield* originalDownloadable(rawId);
        }
        if (downloadInfo.startsWith("http")) {
          const stream = yield* request(downloadInfo);
          const url = stream["url"];
          if (typeof url === "string") {
            return url.includes("m3u8")
              ? createSoundcloudHlsDownloadable(url)
              : createBasicDownloadable(url, "mp3", "soundcloud");
          }
        }
        return yield* transcodingDownloadable(yield* request(`tracks/${rawId}`));
      }),
    resolveUrl: (url) =>
      Effect.gen(function* () {
        const response = yield* request("resolve", { url });
        const kind = text(response["kind"]);
        if (kind === "track") {
          return { kind, id: getCustomSoundcloudId(response) };
        }
        if (kind === "playlist") {
          yield* hydratePlaylist(response);
        }
        return { kind, id: text(response["id"]) };
      }),
  };
};

export class ClientRegistry extends Context.Service<
  ClientRegistry,
  {
    readonly getClient: (source: Source) => SourceClient;
    readonly allSources: ReadonlyArray<Source>;
    readonly loginStatus: Effect.Effect<
      ReadonlyArray<{ source: Source; loggedIn: boolean }>,
      unknown,
      HttpClient
    >;
  }
>()("streamrip/ClientRegistry") {
  static Live = (config: StreamripConfig) =>
    Layer.succeed(ClientRegistry, {
      getClient: (source) => makeClient(source, config),
      allSources: ["qobuz", "tidal", "deezer", "soundcloud"],
      loginStatus: Effect.gen(function* () {
        const sources: ReadonlyArray<Source> = ["qobuz", "tidal", "deezer", "soundcloud"];
        const results: Array<{ source: Source; loggedIn: boolean }> = [];
        for (const source of sources) {
          const client = makeClient(source, config);
          results.push({
            source,
            loggedIn: yield* client.isLoggedIn.pipe(Effect.orElseSucceed(() => false)),
          });
        }
        return results;
      }),
    });
}

export const makeClient = (source: Source, config: StreamripConfig): SourceClient => {
  switch (source) {
    case "qobuz":
      return makeQobuzClient(config);
    case "tidal":
      return makeTidalClient(config);
    case "deezer":
      return makeDeezerClient(config);
    case "soundcloud":
      return makeSoundcloudClient(config);
  }
};
