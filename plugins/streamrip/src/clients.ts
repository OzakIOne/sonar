import { Clock, Context, Effect, Layer, Option, Predicate, Result, Schema } from "effect";
import { HttpClient, HttpClientError, type QueryValue } from "./http-client.ts";
import { asJsonArray, asJsonObject, type JsonInput, type JsonRecord } from "./json.ts";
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
import { extractDeezerDynamicInfo } from "./parse-url.ts";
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

export class ClientError extends Schema.TaggedError<
  ClientError,
  { readonly brand: unique symbol }
>()("ClientError", {
  source: Schema.String,
  message: Schema.String,
}) {}

export interface SearchInput {
  readonly mediaType: MediaType;
  readonly query: string;
  readonly limit?: number;
}

export interface SourceClient {
  readonly source: Source;
  readonly maxQuality: number;
  readonly login: Effect.Effect<void, ClientError, HttpClient>;
  readonly isLoggedIn: Effect.Effect<boolean, never, HttpClient>;
  readonly getMetadata: (
    id: string,
    mediaType: MediaType,
  ) => Effect.Effect<Schema.Json, ClientError, HttpClient>;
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
    input: SearchInput,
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
const QOBUZ_LOGIN_TIMEOUT = "15 seconds";
const QOBUZ_MAX_QUALITY = 4;
const QOBUZ_MIN_QUALITY = 2;
const TIDAL_BASE = "https://api.tidalhifi.com/v1";
const TIDAL_AUTH_URL = "https://auth.tidal.com/v1/oauth2";
const TIDAL_PAGE = 100;
const TIDAL_MAX_QUALITY = 3;
const TIDAL_MIN_QUALITY = 0;
const DEEZER_API = "https://api.deezer.com";
const DEEZER_GATEWAY = "https://www.deezer.com/ajax/gw-light.php";
const DEEZER_PAGE = 300;
const DEEZER_MAX_QUALITY = 2;
const SOUNDCLOUD_BASE = "https://api-v2.soundcloud.com";
const SOUNDCLOUD_MAX_QUALITY = 0;
const MAX_PAGES = 40;
const SOURCES: ReadonlyArray<Source> = ["qobuz", "tidal", "deezer", "soundcloud"];

const decodeJson = Schema.decodeUnknownEffect(Schema.Json);

const decodeJsonText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const tidalQualityName = (quality: number): string | null => {
  switch (quality) {
    case 0:
      return "LOW";
    case 1:
      return "HIGH";
    case 2:
      return "LOSSLESS";
    case 3:
      return "HI_RES";
    default:
      return null;
  }
};
const TIDAL_CLIENT_ID = Buffer.from("ZlgySnhkbW50WldLMGl4VA==", "base64").toString("latin1");
const TIDAL_CLIENT_SECRET = Buffer.from(
  "MU5tNUFmREFqeHJnSkZKYktOV0xlQXlLR1ZHbUlOdVhQUExIVlhBdnhBZz0=",
  "base64",
).toString("latin1");

const asRecord = (value: JsonInput): JsonRecord => asJsonObject(value) ?? {};

const asArray = asJsonArray;

const text = (value: JsonInput): string =>
  Predicate.isString(value) ? value : Predicate.isNumber(value) ? String(value) : "";

const itemsOf = (value: JsonInput): ReadonlyArray<JsonRecord> =>
  asArray(asRecord(value)["items"] ?? value).map((entry) => {
    const record = asRecord(entry);
    const item = record["item"];
    return item === undefined ? record : asRecord(item);
  });

const idsOf = (items: ReadonlyArray<JsonRecord>): ReadonlyArray<string> =>
  items.map((item) => text(item["id"])).filter((id) => id.length > 0);

const dataOf = (body: JsonRecord): ReadonlyArray<JsonRecord> => asArray(body["data"]).map(asRecord);

const nextLinkOf = (body: JsonRecord, field: "next" | "next_href"): string | null => {
  const link = body[field];
  return Predicate.isString(link) && link.length > 0 ? link : null;
};

const offsetsOf = (total: number, page: number): ReadonlyArray<number> | null => {
  const pages = Math.ceil(total / page);
  const count = Number.isFinite(pages) && pages > 0 ? pages : 1;
  if (count > MAX_PAGES) return null;
  const offsets: Array<number> = [];
  for (let index = 1; index < count; index += 1) offsets.push(index * page);
  return offsets;
};

const clampQuality = (requested: number, maxQuality: number): number =>
  Math.min(requested, maxQuality);

const qualityLadder = (input: {
  readonly requested: number;
  readonly maxQuality: number;
  readonly floor: number;
  readonly allowFallback: boolean;
}): ReadonlyArray<number> => {
  const ceiling = clampQuality(input.requested, input.maxQuality);
  const ladder: Array<number> = [ceiling];
  if (!input.allowFallback) return ladder;
  for (let quality = ceiling - 1; quality >= input.floor; quality -= 1) ladder.push(quality);
  return ladder;
};

const bestAvailable = <A>(input: {
  readonly ladder: ReadonlyArray<number>;
  readonly attemptAt: (quality: number) => Effect.Effect<A | null, ClientError, HttpClient>;
  readonly exhausted: ClientError;
}): Effect.Effect<A, ClientError, HttpClient> =>
  Effect.gen(function* () {
    let last = input.exhausted;
    for (const quality of input.ladder) {
      const outcome = yield* Effect.result(input.attemptAt(quality));
      if (Result.isSuccess(outcome)) {
        if (outcome.success !== null) return outcome.success;
        continue;
      }
      last = outcome.failure;
    }
    return yield* Effect.fail(last);
  });

const messageOf = <E>(error: E): string => (error instanceof Error ? error.message : String(error));

interface QobuzSession {
  appId: string;
  secrets: ReadonlyArray<string>;
  token: string;
  secret: string | null;
  loggedIn: boolean;
}

const makeQobuzClient = (config: StreamripConfig): SourceClient => {
  const session: QobuzSession = {
    appId: config.qobuz?.appId ?? "",
    secrets: [...(config.qobuz?.secrets ?? [])],
    token: "",
    secret: null,
    loggedIn: false,
  };

  const fail = (message: string): ClientError => new ClientError({ source: "qobuz", message });

  const request = (
    path: string,
    query?: Record<string, QueryValue>,
  ): Effect.Effect<JsonRecord, ClientError, HttpClient> =>
    Effect.gen(function* () {
      if (config.qobuz === undefined) {
        return yield* Effect.fail(fail("No Qobuz credentials configured"));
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
  });

  const ensureSecret: Effect.Effect<string, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.secret !== null) return session.secret;
    yield* ensureAppId;
    const secret = yield* getValidSecret(session.secrets, {
      appId: session.appId,
      userAuthToken: session.token,
    }).pipe(Effect.mapError((error) => fail(messageOf(error))));
    session.secret = secret;
    return secret;
  });

  const loginMessage = (status: number): string => {
    if (status === 401) return "Invalid Qobuz credentials";
    if (status === 400) return "Invalid Qobuz app id";
    if (status === 0) return "Qobuz login request failed";
    return `Qobuz login rejected with status ${status}`;
  };

  const userLogin = (
    body: Record<string, string>,
  ): Effect.Effect<JsonRecord, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const client = yield* HttpClient;
      const response = yield* client
        .postJsonValue({
          url: `${QOBUZ_BASE}/user/login`,
          body,
          options: { headers: { "X-App-Id": session.appId } },
        })
        .pipe(
          Effect.timeoutOrElse({
            duration: QOBUZ_LOGIN_TIMEOUT,
            orElse: () => Effect.fail(fail("Qobuz login timed out")),
          }),
          Effect.mapError((error) =>
            error instanceof ClientError ? error : fail(loginMessage(error.status)),
          ),
        );
      return asRecord(response);
    });

  const login: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.loggedIn) return;
    const credentials = config.qobuz;
    if (credentials === undefined) {
      return yield* Effect.fail(fail("No Qobuz credentials configured"));
    }
    if (credentials.emailOrUserId.length === 0 || credentials.passwordOrToken.length === 0) {
      return yield* Effect.fail(fail("Qobuz login requires emailOrUserId and passwordOrToken"));
    }
    yield* ensureAppId;
    const response = yield* userLogin(
      credentials.useAuthToken
        ? {
            user_id: credentials.emailOrUserId,
            user_auth_token: credentials.passwordOrToken,
            app_id: session.appId,
          }
        : {
            email: credentials.emailOrUserId,
            password: credentials.passwordOrToken,
            app_id: session.appId,
          },
    );
    const parameters = asArray(asRecord(asRecord(response["user"])["credential"])["parameters"]);
    if (parameters.length === 0) {
      return yield* Effect.fail(fail("Qobuz free accounts cannot download tracks"));
    }
    const token = text(response["user_auth_token"]);
    if (token.length === 0) {
      return yield* Effect.fail(fail("Qobuz did not return a user auth token"));
    }
    session.token = token;
    yield* ensureSecret;
    session.loggedIn = true;
  });

  const offsetsFor = (
    label: string,
    total: number,
  ): Effect.Effect<ReadonlyArray<number>, ClientError> =>
    Effect.gen(function* () {
      const offsets = offsetsOf(total, QOBUZ_PAGE);
      if (offsets === null) {
        return yield* Effect.fail(fail(`Qobuz pagination of ${label} exceeded ${MAX_PAGES} pages`));
      }
      return offsets;
    });

  const albumPages = (input: {
    readonly path: string;
    readonly idField: string;
    readonly id: string;
  }): Effect.Effect<ReadonlyArray<string>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const path = input.path;
      const idField = input.idField;
      const id = input.id;
      const first = yield* request(path, {
        [idField]: id,
        extra: "albums",
        limit: QOBUZ_PAGE,
        offset: 0,
      });
      const collection = asRecord(first["albums"]);
      const items = [...itemsOf(collection)];
      const total = Number(collection["total"] ?? items.length);
      const offsets = yield* offsetsFor(path, total);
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

  const albumWithAllTracks = (id: string): Effect.Effect<JsonRecord, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const first = yield* request("album/get", { album_id: id, limit: QOBUZ_PAGE, offset: 0 });
      const tracks = asRecord(first["tracks"]);
      const items = [...itemsOf(tracks)];
      const total = Number(tracks["total"] ?? first["tracks_count"] ?? items.length);
      const offsets = yield* offsetsFor("album/get", total);
      if (offsets.length > 0) {
        const pages = yield* Effect.forEach(
          offsets,
          (offset) => request("album/get", { album_id: id, limit: QOBUZ_PAGE, offset }),
          { concurrency: 3 },
        );
        for (const page of pages) items.push(...itemsOf(asRecord(page["tracks"])));
      }
      return { ...first, tracks: { items } };
    });

  const qobuzDownloadable = (input: {
    readonly id: string;
    readonly quality: number;
    readonly secret: string;
  }): Effect.Effect<Downloadable, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const id = input.id;
      const quality = input.quality;
      const secret = input.secret;
      const formatId = getQobuzFormatId(quality);
      const now = yield* Clock.currentTimeMillis;
      const timestamp = Math.floor(now / 1000);
      const response = yield* request("track/getFileUrl", {
        track_id: id,
        format_id: formatId,
        intent: "stream",
        request_ts: timestamp,
        request_sig: makeRequestSig({ trackId: id, formatId, timestamp, secret }),
      });
      const url = response["url"];
      if (!Predicate.isString(url)) {
        const restrictions = asArray(response["restrictions"]).map(asRecord);
        const code = text(restrictions[0]?.["code"]);
        return yield* Effect.fail(
          fail(code.length > 0 ? `Restricted: ${code}` : `No download URL for track ${id}`),
        );
      }
      return createQobuzDownloadable(url, quality >= 2 ? "flac" : "mp3");
    });

  return {
    source: "qobuz",
    maxQuality: QOBUZ_MAX_QUALITY,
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
      Effect.gen(function* () {
        const response = yield* albumWithAllTracks(id);
        return yield* albumFromQobuz(response);
      }),
    getTrackMetadata: (id, album) =>
      Effect.gen(function* () {
        const response = yield* request("track/get", { track_id: id });
        const albumMeta = album ?? (yield* albumFromTrackResp(response, "qobuz"));
        const track = trackFromResp({ album: albumMeta, source: "qobuz", resp: response });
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
        const offsets = yield* offsetsFor("playlist/get", total);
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
        return playlistFromResp({ source: "qobuz", id, resp: { ...first, tracks: { items } } });
      }),
    getAlbumTrackIds: (id) =>
      albumWithAllTracks(id).pipe(Effect.map((response) => albumTrackIds("qobuz", response))),
    getArtistAlbumIds: (id) => albumPages({ path: "artist/get", idField: "artist_id", id }),
    getLabelAlbumIds: (id) => albumPages({ path: "label/get", idField: "label_id", id }),
    search: (input) =>
      Effect.gen(function* () {
        const mediaType = input.mediaType;
        const query = input.query;
        const limit = input.limit ?? QOBUZ_PAGE;
        const wanted = Math.min(limit, QOBUZ_PAGE);
        const first = yield* request(`${mediaType}/search`, { query, limit: wanted, offset: 0 });
        const collection = asRecord(first[`${mediaType}s`]);
        const items = [...itemsOf(collection)];
        const available = Number(collection["total"] ?? items.length);
        const total = wanted < available ? wanted : available;
        const offsets = yield* offsetsFor(`${mediaType}/search`, total);
        if (offsets.length > 0) {
          const pages = yield* Effect.forEach(
            offsets,
            (offset) => request(`${mediaType}/search`, { query, limit: QOBUZ_PAGE, offset }),
            { concurrency: 3 },
          );
          for (const page of pages) items.push(...itemsOf(asRecord(page[`${mediaType}s`])));
        }
        return searchResultsFromPages({
          source: "qobuz",
          mediaType,
          pages: [{ [`${mediaType}s`]: { items: items.slice(0, total) } }],
        });
      }),
    getDownloadable: (id, quality) =>
      Effect.gen(function* () {
        const secret = yield* ensureSecret;
        return yield* bestAvailable({
          ladder: qualityLadder({
            requested: quality,
            maxQuality: QOBUZ_MAX_QUALITY,
            floor: QOBUZ_MIN_QUALITY,
            allowFallback: config.lowerQualityIfNotAvailable,
          }),
          attemptAt: (attempt) => qobuzDownloadable({ id, quality: attempt, secret }),
          exhausted: fail(`No download URL for track ${id}`),
        });
      }),
    resolveUrl: () => Effect.fail(fail("resolveUrl not supported for qobuz")),
  };
};

const makeTidalClient = (config: StreamripConfig): SourceClient => {
  const session = {
    accessToken: config.tidal?.accessToken ?? "",
    expiresAt: Number(config.tidal?.tokenExpiry ?? 0),
    countryCode: config.tidal?.countryCode ?? "US",
  };

  const fail = (message: string): ClientError => new ClientError({ source: "tidal", message });

  const refresh: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (config.tidal === undefined) {
      return yield* Effect.fail(fail("No Tidal credentials"));
    }
    const client = yield* HttpClient;
    const response = yield* client
      .postForm({
        url: `${TIDAL_AUTH_URL}/token`,
        params: {
          client_id: TIDAL_CLIENT_ID,
          refresh_token: config.tidal.refreshToken,
          grant_type: "refresh_token",
          scope: "r_usr+w_usr+w_sub",
        },
        headers: {
          Authorization: `Basic ${Buffer.from(`${TIDAL_CLIENT_ID}:${TIDAL_CLIENT_SECRET}`).toString("base64")}`,
        },
      })
      .pipe(Effect.mapError((error) => fail(`Token refresh failed: ${error.message}`)));
    const body = yield* Effect.tryPromise({
      try: () => response.json(),
      catch: (error) => fail(`Token refresh failed: ${messageOf(error)}`),
    }).pipe(
      Effect.flatMap(decodeJson),
      Effect.mapError((error) =>
        error instanceof ClientError ? error : fail(`Token refresh failed: ${error.message}`),
      ),
    );
    const record = asRecord(body);
    const accessToken = record["access_token"];
    if (!Predicate.isString(accessToken)) {
      return yield* Effect.fail(fail("No access_token in refresh response"));
    }
    session.accessToken = accessToken;
    const now = yield* Clock.currentTimeMillis;
    session.expiresAt = Number(record["expires_in"] ?? 0) + Math.floor(now / 1000);
  });

  const ensureToken: Effect.Effect<string, ClientError, HttpClient> = Effect.gen(function* () {
    const expiresAt = session.expiresAt;
    const now = yield* Clock.currentTimeMillis;
    const valid = Number.isFinite(expiresAt) && expiresAt - now / 1000 >= 86_400;
    if (session.accessToken.length === 0 || !valid) {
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
    if (Predicate.isNumber(status) && status !== 200) {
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
  ): Effect.Effect<JsonRecord, ClientError, HttpClient> =>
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
  ): Effect.Effect<ReadonlyArray<JsonRecord>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const first = yield* request(path, { ...query, limit: TIDAL_PAGE, offset: 0 });
      const items = [...itemsOf(first)];
      const total = Number(
        first["totalNumberOfItems"] ?? first["numberOfTracks"] ?? first["total"] ?? items.length,
      );
      let offset = TIDAL_PAGE;
      let pages = 1;
      while (items.length < total) {
        if (pages >= MAX_PAGES) {
          return yield* Effect.fail(
            fail(`Tidal pagination of ${path} exceeded ${MAX_PAGES} pages`),
          );
        }
        const page = itemsOf(yield* request(path, { ...query, limit: TIDAL_PAGE, offset }));
        if (page.length === 0) return items;
        items.push(...page);
        offset += TIDAL_PAGE;
        pages += 1;
      }
      return items;
    });

  const unsyncedLyrics = config.conversion.enabled && config.conversion.codec === "mp3";

  const chosenLyrics = (plain: string, synced: string): string | null => {
    const chosen = unsyncedLyrics || synced.length === 0 ? plain : synced;
    return chosen.length > 0 ? chosen : null;
  };

  const lyrics = (id: string): Effect.Effect<string | null, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const token = yield* ensureSession;
      const client = yield* HttpClient;
      const body = yield* client
        .getJsonValue(`https://tidal.com/v1/tracks/${id}/lyrics`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        .pipe(
          Effect.catch((error) =>
            error.status === 404
              ? Effect.succeed({})
              : Effect.fail(fail(`Tidal lyrics request failed: ${error.message}`)),
          ),
        );
      const response = asRecord(body);
      return chosenLyrics(text(response["lyrics"]), text(response["subtitles"]));
    });

  const parseManifest = (encoded: string): JsonRecord | null =>
    Option.match(decodeJsonText(Buffer.from(encoded, "base64").toString("utf-8")), {
      onNone: () => null,
      onSome: asRecord,
    });

  const attemptDownloadable = (
    id: string,
    quality: number,
  ): Effect.Effect<Downloadable | null, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const audioquality = tidalQualityName(quality);
      if (audioquality === null) {
        return yield* Effect.fail(fail(`Unsupported Tidal quality ${quality}`));
      }
      const response = yield* request(`tracks/${id}/playbackinfopostpaywall`, {
        audioquality,
        playbackmode: "STREAM",
        assetpresentation: "FULL",
      });
      const encoded = response["manifest"];
      if (!Predicate.isString(encoded)) {
        const userMessage = text(response["userMessage"]);
        return yield* Effect.fail(
          fail(userMessage.length > 0 ? userMessage : `No playback manifest for track ${id}`),
        );
      }
      const manifest = parseManifest(encoded);
      if (manifest === null) return null;
      const url = asArray(manifest["urls"])[0];
      if (!Predicate.isString(url)) {
        return yield* Effect.fail(fail(`No playback URL for track ${id}`));
      }
      const encryptionKey =
        manifest["encryptionType"] === "NONE" ? null : text(manifest["keyId"]) || null;
      const codec = text(manifest["codecs"]).toLowerCase();
      const extension = codec === "flac" || codec === "mqa" ? "flac" : "m4a";
      return createTidalDownloadable({ m3u8OrUrl: url, extension, encryptionKey, trackId: id });
    });

  return {
    source: "tidal",
    maxQuality: TIDAL_MAX_QUALITY,
    login: ensureSession.pipe(Effect.asVoid),
    isLoggedIn: ensureSession.pipe(
      Effect.map(() => true),
      Effect.catch(() => Effect.succeed(false)),
    ),
    getMetadata: (id, mediaType) =>
      Effect.gen(function* () {
        const response = yield* request(`${mediaType}s/${id}`);
        if (mediaType === "album" || mediaType === "playlist") {
          return { ...response, tracks: yield* collectItems(`${mediaType}s/${id}/items`) };
        }
        if (mediaType === "artist") {
          return { ...response, albums: yield* collectItems(`artists/${id}/albums`) };
        }
        return response;
      }),
    getAlbumMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* request(`albums/${id}`);
        const album = yield* albumFromTidal(response);
        return album === null
          ? yield* Effect.fail(fail(`Album ${id} is not available to stream`))
          : album;
      }),
    getTrackMetadata: (id, album) =>
      Effect.gen(function* () {
        const response = yield* request(`tracks/${id}`);
        const albumMeta = album ?? (yield* albumFromTrackResp(response, "tidal"));
        const track = trackFromResp({ album: albumMeta, source: "tidal", resp: response });
        if (track === null) {
          return yield* Effect.fail(fail(`Track ${id} not available`));
        }
        return { ...track, lyrics: yield* lyrics(id) };
      }),
    getPlaylistMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* request(`playlists/${id}`);
        const tracks = yield* collectItems(`playlists/${id}/items`);
        return playlistFromResp({ source: "tidal", id, resp: { ...response, tracks } });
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
    search: (input) =>
      request(`search/${input.mediaType}s`, {
        query: input.query,
        limit: Math.min(input.limit ?? 300, 300),
      }).pipe(
        Effect.map((response) =>
          searchResultsFromPages({
            source: "tidal",
            mediaType: input.mediaType,
            pages: [response],
          }),
        ),
      ),
    getDownloadable: (id, quality) =>
      bestAvailable({
        ladder: qualityLadder({
          requested: quality,
          maxQuality: TIDAL_MAX_QUALITY,
          floor: TIDAL_MIN_QUALITY,
          allowFallback: config.lowerQualityIfNotAvailable,
        }),
        attemptAt: (attempt) => attemptDownloadable(id, attempt),
        exhausted: fail(`No streamable manifest for track ${id}`),
      }),
    resolveUrl: () => Effect.fail(fail("resolveUrl not supported for tidal")),
  };
};

const makeDeezerClient = (config: StreamripConfig): SourceClient => {
  const session = {
    arl: config.deezer?.arl ?? "",
    apiToken: "",
    licenseToken: "",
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
    const apiToken = text(results["checkForm"]);
    if (apiToken.length === 0) {
      return yield* Effect.fail(fail("Deezer did not return an API token"));
    }
    const licenseToken = text(asRecord(user["OPTIONS"])["license_token"]);
    if (licenseToken.length === 0) {
      return yield* Effect.fail(fail("Deezer did not return a license token"));
    }
    session.apiToken = apiToken;
    session.licenseToken = licenseToken;
  });

  const ensureSession: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.apiToken.length > 0) return;
    yield* login;
  });

  const requestUrl = (
    url: string,
    query?: Record<string, QueryValue>,
  ): Effect.Effect<JsonRecord, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const headers = yield* authenticated();
      const client = yield* HttpClient;
      const body = yield* client
        .getJsonValue(url, {
          headers,
          ...(query === undefined ? {} : { query }),
        })
        .pipe(Effect.mapError((error) => fail(error.message)));
      return asRecord(body);
    });

  const request = (
    path: string,
    query?: Record<string, QueryValue>,
  ): Effect.Effect<JsonRecord, ClientError, HttpClient> =>
    requestUrl(`${DEEZER_API}/${path}`, query);

  const pinnedPageUrl = (next: string): Effect.Effect<string, ClientError> => {
    if (!URL.canParse(next)) {
      return Effect.fail(fail("Refusing to replay a next page that is not an absolute url"));
    }
    const parsed = new URL(next);
    return parsed.origin === DEEZER_API
      ? Effect.succeed(`${DEEZER_API}${parsed.pathname}${parsed.search}`)
      : Effect.fail(fail(`Refusing to replay a next page outside ${DEEZER_API}`));
  };

  const collect = (
    path: string,
  ): Effect.Effect<ReadonlyArray<JsonRecord>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const first = yield* request(path, { limit: DEEZER_PAGE });
      const items = [...dataOf(first)];
      let next = nextLinkOf(first, "next");
      let pages = 1;
      while (next !== null) {
        if (pages >= MAX_PAGES) {
          return yield* Effect.fail(
            fail(`Deezer pagination of ${path} exceeded ${MAX_PAGES} pages`),
          );
        }
        const page = yield* pinnedPageUrl(next).pipe(Effect.flatMap((url) => requestUrl(url)));
        items.push(...dataOf(page));
        next = nextLinkOf(page, "next");
        pages += 1;
      }
      return items;
    });

  const resolveDownloadable = (input: {
    readonly id: string;
    readonly quality: number;
    readonly allowFallback: boolean;
  }): Effect.Effect<Downloadable, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const id = input.id;
      const quality = input.quality;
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
        Predicate.isNumber(fallback) || Predicate.isString(fallback) ? text(fallback) : "";

      if (!Predicate.isString(trackToken) || sizes.every((size) => size === 0)) {
        if (input.allowFallback && fallbackId.length > 0 && fallbackId !== id) {
          return yield* resolveDownloadable({ id: fallbackId, quality, allowFallback: false });
        }
        return yield* Effect.fail(fail(`No streamable format for track ${id}`));
      }

      const formats = [
        { quality: 0, format: "MP3_128", size: sizes[0] ?? 0 },
        { quality: 1, format: "MP3_320", size: sizes[1] ?? 0 },
        { quality: 2, format: "FLAC", size: sizes[2] ?? 0 },
      ].filter((entry) => entry.size > 0);
      const chosen = formats.filter((entry) => entry.quality <= quality).pop();
      if (chosen === undefined) {
        return yield* Effect.fail(
          fail(`No Deezer format at or below the requested quality ${quality} for track ${id}`),
        );
      }
      if (chosen.quality < quality && !config.lowerQualityIfNotAvailable) {
        return yield* Effect.fail(
          fail(`The requested quality ${quality} is not available and fallback is disabled`),
        );
      }

      const license = yield* client
        .postJsonValue({
          url: "https://media.deezer.com/v1/get_url",
          body: {
            license_token: session.licenseToken,
            media: [
              { type: "FULL", formats: [{ cipher: "BF_CBC_STRIPE", format: chosen.format }] },
            ],
            track_tokens: [trackToken],
          },
          options: { headers },
        })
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
      if (!Predicate.isString(url)) {
        return yield* Effect.fail(fail("No download URL"));
      }
      return createDeezerDownloadable(url, {
        quality: chosen.quality,
        qualityToSize: sizes,
        id,
      });
    });

  const albumMetadataForTrack = (
    trackResponse: JsonRecord,
  ): Effect.Effect<AlbumMetadata, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const albumId = text(asRecord(trackResponse["album"])["id"]);
      if (albumId.length === 0) return yield* albumFromTrackResp(trackResponse, "deezer");
      const albumResponse = yield* request(`album/${albumId}`);
      const tracks = yield* collect(`album/${albumId}/tracks`);
      return yield* albumFromDeezer({ ...albumResponse, tracks: { data: tracks } });
    });

  return {
    source: "deezer",
    maxQuality: DEEZER_MAX_QUALITY,
    login: login.pipe(Effect.asVoid),
    isLoggedIn: login.pipe(
      Effect.map(() => true),
      Effect.catch(() => Effect.succeed(false)),
    ),
    getMetadata: (id, mediaType) => request(`${mediaType}/${id}`),
    getAlbumMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* request(`album/${id}`);
        return yield* albumFromDeezer(response);
      }),
    getTrackMetadata: (id, album) =>
      Effect.gen(function* () {
        const response = yield* request(`track/${id}`);
        const albumMeta = album ?? (yield* albumMetadataForTrack(response));
        const track = trackFromResp({ album: albumMeta, source: "deezer", resp: response });
        if (track === null) {
          return yield* Effect.fail(fail(`Track ${id} not available`));
        }
        return track;
      }),
    getPlaylistMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* request(`playlist/${id}`);
        const tracks = yield* collect(`playlist/${id}/tracks`);
        return playlistFromResp({
          source: "deezer",
          id,
          resp: { ...response, tracks: { data: tracks } },
        });
      }),
    getAlbumTrackIds: (id) =>
      collect(`album/${id}/tracks`).pipe(
        Effect.map((tracks) => albumTrackIds("deezer", { tracks: { data: tracks } })),
      ),
    getArtistAlbumIds: (id) => collect(`artist/${id}/albums`).pipe(Effect.map(idsOf)),
    getLabelAlbumIds: () => Effect.fail(fail("Labels are only available on Qobuz")),
    search: (input) =>
      request(`search/${input.mediaType}`, {
        q: input.query,
        limit: Math.min(input.limit ?? DEEZER_PAGE, DEEZER_PAGE),
      }).pipe(
        Effect.map((response) =>
          searchResultsFromPages({
            source: "deezer",
            mediaType: input.mediaType,
            pages: [response],
          }),
        ),
      ),
    getDownloadable: (id, quality) =>
      resolveDownloadable({
        id,
        quality: clampQuality(quality, DEEZER_MAX_QUALITY),
        allowFallback: true,
      }),
    resolveUrl: (url) =>
      Effect.flatMap(HttpClient, (client) =>
        client.getText(url).pipe(
          Effect.flatMap((html) => {
            const info = extractDeezerDynamicInfo(html);
            return info === null
              ? Effect.fail(fail("Could not resolve dynamic link"))
              : Effect.succeed({ kind: info.mediaType, id: info.itemId });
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

const getCustomSoundcloudId = (response: JsonRecord): string => {
  const itemId = text(response["id"]);
  if (response["streamable"] !== true || response["policy"] === "BLOCK") {
    return `${itemId}|${SOUNDCLOUD_NON_STREAMABLE}`;
  }
  if (response["downloadable"] === true && response["has_downloads_left"] === true) {
    return `${itemId}|${SOUNDCLOUD_ORIGINAL_DOWNLOAD}`;
  }
  const media = asRecord(response["media"]);
  const transcodings = asArray(media["transcodings"]).map(asRecord);
  const format = (entry: JsonRecord) => asRecord(entry["format"]);
  const chosen =
    transcodings.find((entry) => {
      const info = format(entry);
      return info["protocol"] === "hls" && info["mime_type"] === "audio/mpeg";
    }) ?? transcodings.find((entry) => format(entry)["protocol"] === "progressive");
  const url = chosen?.["url"];
  return Predicate.isString(url) ? `${itemId}|${url}` : `${itemId}|${SOUNDCLOUD_NON_STREAMABLE}`;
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
    clientId: config.soundcloud?.clientId ?? "",
    appVersion: config.soundcloud?.appVersion ?? "",
  };

  const fail = (message: string): ClientError => new ClientError({ source: "soundcloud", message });

  const authenticate: Effect.Effect<void, ClientError, HttpClient> = Effect.gen(function* () {
    if (session.clientId.length > 0 && session.appVersion.length > 0) return;
    const refreshed = yield* refreshSoundcloudTokens;
    session.clientId = refreshed.clientId;
    session.appVersion = refreshed.appVersion;
  });

  const fetchRaw = (
    path: string,
    query: Record<string, string>,
  ): Effect.Effect<Schema.Json, ClientError | HttpClientError, HttpClient> =>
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

  const fetchWithAuth = (
    path: string,
    query: Record<string, string>,
  ): Effect.Effect<Schema.Json, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const body = yield* fetchRaw(path, query).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            if (error instanceof ClientError) return yield* Effect.fail(error);
            if (error.status !== 401) return yield* Effect.fail(fail(error.message));
            const refreshed = yield* refreshSoundcloudTokens;
            session.clientId = refreshed.clientId;
            session.appVersion = refreshed.appVersion;
            return yield* fetchRaw(path, query).pipe(
              Effect.mapError((retryError) => fail(retryError.message)),
            );
          }),
        ),
      );
      return body;
    });

  const request = (
    path: string,
    query: Record<string, string> = {},
  ): Effect.Effect<JsonRecord, ClientError, HttpClient> =>
    fetchWithAuth(path, query).pipe(Effect.map((body) => asRecord(body)));

  const requestList = (
    path: string,
    query: Record<string, string> = {},
  ): Effect.Effect<ReadonlyArray<JsonRecord>, ClientError, HttpClient> =>
    fetchWithAuth(path, query).pipe(Effect.map((body) => asArray(body).map(asRecord)));

  const hydratePlaylist = (
    response: JsonRecord,
  ): Effect.Effect<JsonRecord, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const entries = asArray(response["tracks"]);
      const tracks = entries.map(asRecord);
      if (tracks.length === 0) return response;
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
        (ids) => requestList("tracks", { ids: ids.join(",") }),
        { concurrency: 2 },
      );
      const byId = new Map<string, JsonRecord>();
      for (const page of fetched) {
        for (const entry of page) {
          byId.set(text(entry["id"]), entry);
        }
      }
      const hydrated = entries.map((entry) => {
        const track = asJsonObject(entry);
        if (track === undefined) return entry;
        const merged = { ...track, ...byId.get(text(track["id"])) };
        return { ...merged, id: getCustomSoundcloudId(merged) };
      });
      return { ...response, tracks: hydrated };
    });

  const originalDownloadable = (
    itemId: string,
  ): Effect.Effect<Downloadable, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const response = yield* request(`tracks/${itemId}/download`);
      const redirect = response["redirectUri"];
      if (!Predicate.isString(redirect)) {
        return yield* Effect.fail(fail("No redirect URI"));
      }
      return createSoundcloudOriginalDownloadable(redirect);
    });

  const transcodingDownloadable = (
    track: JsonRecord,
  ): Effect.Effect<Downloadable, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const chosen = (() => {
        const media = asRecord(track["media"]);
        const transcodings = asArray(media["transcodings"]).map(asRecord);
        const format = (entry: JsonRecord) => asRecord(entry["format"]);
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
      if (!Predicate.isString(transcodingUrl)) {
        return yield* Effect.fail(fail("No stream URL"));
      }
      const stream = yield* request(transcodingUrl);
      const url = stream["url"];
      if (!Predicate.isString(url)) {
        return yield* Effect.fail(fail("No final stream URL"));
      }
      return url.includes("m3u8")
        ? createSoundcloudHlsDownloadable(url)
        : createBasicDownloadable({ url, extension: "mp3", source: "soundcloud" });
    });

  const searchCollection = (mediaType: MediaType, body: JsonRecord): ReadonlyArray<JsonRecord> =>
    asArray(body["collection"])
      .map(asRecord)
      .map((item) => (mediaType === "track" ? { ...item, id: getCustomSoundcloudId(item) } : item));

  const searchAll = (
    input: SearchInput,
  ): Effect.Effect<ReadonlyArray<SearchResultItem>, ClientError, HttpClient> =>
    Effect.gen(function* () {
      const mediaType = input.mediaType;
      const query = input.query;
      const limit = input.limit ?? 50;
      const path = `search/${mediaType === "artist" ? "users" : `${mediaType}s`}`;
      const first = yield* request(path, {
        q: query,
        limit: String(limit),
        linked_partitioning: "1",
      });
      const pages: Array<ReadonlyArray<JsonRecord>> = [searchCollection(mediaType, first)];
      let next = nextLinkOf(first, "next_href");
      let fetched = 1;
      while (next !== null) {
        if (fetched >= MAX_PAGES) {
          return yield* Effect.fail(
            fail(`SoundCloud search of ${path} exceeded ${MAX_PAGES} pages`),
          );
        }
        const page = yield* request(next);
        pages.push(searchCollection(mediaType, page));
        next = nextLinkOf(page, "next_href");
        fetched += 1;
      }
      return searchResultsFromPages({ source: "soundcloud", mediaType, pages });
    });

  return {
    source: "soundcloud",
    maxQuality: SOUNDCLOUD_MAX_QUALITY,
    login: authenticate,
    isLoggedIn: authenticate.pipe(
      Effect.map(() => true),
      Effect.catch(() => Effect.succeed(false)),
    ),
    getMetadata: (id, mediaType) =>
      Effect.gen(function* () {
        const itemId = text(id.split("|")[0]);
        const response = yield* request(`${mediaType}s/${itemId}`);
        return mediaType === "track"
          ? { ...response, id: getCustomSoundcloudId(response) }
          : response;
      }),
    getAlbumMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* request(`playlists/${id}`);
        return yield* albumFromSoundcloud(response);
      }),
    getTrackMetadata: (id) =>
      Effect.gen(function* () {
        const itemId = text(id.split("|")[0]);
        const response = yield* request(`tracks/${itemId}`);
        const albumMeta = yield* albumFromSoundcloud(response);
        const track = trackFromResp({ album: albumMeta, source: "soundcloud", resp: response });
        if (track === null) {
          return yield* Effect.fail(fail(`Track ${id} not available`));
        }
        return track;
      }),
    getPlaylistMetadata: (id) =>
      Effect.gen(function* () {
        const response = yield* hydratePlaylist(yield* request(`playlists/${id}`));
        return playlistFromResp({ source: "soundcloud", id, resp: response });
      }),
    getAlbumTrackIds: () => Effect.fail(fail("SoundCloud has no albums")),
    getArtistAlbumIds: () => Effect.fail(fail("SoundCloud has no artist discographies")),
    getLabelAlbumIds: () => Effect.fail(fail("Labels are only available on Qobuz")),
    search: searchAll,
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
          if (Predicate.isString(url)) {
            return url.includes("m3u8")
              ? createSoundcloudHlsDownloadable(url)
              : createBasicDownloadable({ url, extension: "mp3", source: "soundcloud" });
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

const makeClientRegistry = (config: StreamripConfig) => {
  const clients = new Map<Source, SourceClient>();
  const clientFor = (source: Source): SourceClient => {
    const cached = clients.get(source);
    if (cached !== undefined) return cached;
    const created = makeClient(source, config);
    clients.set(source, created);
    return created;
  };
  return {
    getClient: clientFor,
    allSources: SOURCES,
    loginStatus: Effect.forEach(SOURCES, (source) =>
      Effect.map(clientFor(source).isLoggedIn, (loggedIn) => ({ source, loggedIn })),
    ),
  };
};

export class ClientRegistry extends Context.Service<
  ClientRegistry,
  {
    readonly getClient: (source: Source) => SourceClient;
    readonly allSources: ReadonlyArray<Source>;
    readonly loginStatus: Effect.Effect<
      ReadonlyArray<{ source: Source; loggedIn: boolean }>,
      never,
      HttpClient
    >;
  }
>()("streamrip/ClientRegistry") {
  static Live = (config: StreamripConfig) =>
    Layer.succeed(ClientRegistry, makeClientRegistry(config));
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
