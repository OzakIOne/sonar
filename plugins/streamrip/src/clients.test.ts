import { describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import {
  HttpClient,
  HttpClientError,
  type HttpClientShape,
  type HttpRequestOptions,
} from "./http-client.ts";
import { makeClient } from "./clients.ts";
import { decodeConfigResult } from "./config.ts";
import type { StreamripConfig } from "./types.ts";

interface Call {
  readonly url: string;
  readonly options?: HttpRequestOptions;
  readonly body?: unknown;
}

const notFound = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 404, message: "not stubbed" });

const makeHttpStub = (
  handler: (url: string, options?: HttpRequestOptions) => unknown,
  getHandler?: (url: string, options?: HttpRequestOptions) => Response | HttpClientError,
  postHandler?: (url: string, body: unknown) => unknown,
  textHandler?: (url: string) => string | HttpClientError,
) => {
  const calls: Array<Call> = [];
  const record = (url: string, options?: HttpRequestOptions): unknown => {
    calls.push(options === undefined ? { url } : { url, options });
    return handler(url, options);
  };
  const decode = <A>(
    url: string,
    schema: { decode: (value: unknown) => Effect.Effect<A, unknown> },
    value: unknown,
  ): Effect.Effect<A, HttpClientError> =>
    schema
      .decode(value)
      .pipe(
        Effect.mapError((error) => new HttpClientError({ url, status: 0, message: String(error) })),
      );
  const shape: HttpClientShape = {
    get: (url, options) => {
      if (getHandler === undefined) return Effect.fail(notFound(url));
      const result = getHandler(url, options);
      return result instanceof HttpClientError ? Effect.fail(result) : Effect.succeed(result);
    },
    getJsonValue: (url, options) => Effect.succeed(record(url, options)),
    getJson: (url, schema, options) =>
      Effect.flatMap(shape.getJsonValue(url, options), (value) => decode(url, schema, value)),
    getText: (url) => {
      if (textHandler === undefined) return Effect.fail(notFound(url));
      const result = textHandler(url);
      return result instanceof HttpClientError ? Effect.fail(result) : Effect.succeed(result);
    },
    post: (url) => Effect.fail(notFound(url)),
    postForm: (url) => Effect.fail(notFound(url)),
    postJsonValue: (url, body, options) => {
      calls.push(options === undefined ? { url, body } : { url, options, body });
      const result = postHandler === undefined ? handler(url, options) : postHandler(url, body);
      return result instanceof HttpClientError ? Effect.fail(result) : Effect.succeed(result);
    },
    downloadToFile: () => Effect.succeed(0),
    head: () => Effect.succeed(0),
  };
  return { calls, layer: Layer.succeed(HttpClient, HttpClient.of(shape)) };
};

const makeHtmlStub = (html: string) =>
  makeHttpStub(
    () => ({ data: [], total: 0 }),
    undefined,
    undefined,
    () => html,
  );

const run = <A>(effect: Effect.Effect<A, unknown, HttpClient>, layer: Layer.Layer<HttpClient>) =>
  Effect.runPromise(Effect.provide(effect, layer));

const failureOf = (
  effect: Effect.Effect<unknown, unknown, HttpClient>,
  layer: Layer.Layer<HttpClient>,
) =>
  Effect.runPromise(Effect.provide(effect, layer)).then(
    () => null,
    (error: { message: string }) => error,
  );

const futureExpiry = (): string => String(Math.floor(Date.now() / 1000) + 100_000);

const configOf = (raw: Record<string, unknown>): StreamripConfig => {
  const result = decodeConfigResult(raw, "/tmp/streamrip");
  if (!result.ok) throw new Error(`config fixture is invalid: ${result.message}`);
  return result.config;
};

const qobuzConfig = (overrides: Record<string, unknown> = {}) =>
  configOf({
    qobuz: {
      useAuthToken: true,
      emailOrUserId: "user",
      passwordOrToken: "token",
      appId: "app-id",
      secrets: ["secret"],
      ...overrides,
    },
  });

const QOBUZ_API = "https://www.qobuz.com/api.json/0.2";

const qobuzLoginPayload = (): Record<string, unknown> => ({
  user: { credential: { parameters: [{}] } },
  user_auth_token: "uat",
});

const qobuzLoginResponse = (): Response =>
  new Response(JSON.stringify(qobuzLoginPayload()), { status: 200 });

const qobuzCalls = (calls: ReadonlyArray<Call>, path: string): ReadonlyArray<Call> =>
  calls.filter((call) => call.url === `${QOBUZ_API}/${path}`);

describe("qobuz client", () => {
  it("sends album_id as a query parameter, never as a header", async () => {
    const config = qobuzConfig();
    const stub = makeHttpStub(
      () => ({ tracks: { items: [{ id: "1" }, { id: "2" }] } }),
      () => qobuzLoginResponse(),
      qobuzLoginPayload,
    );

    const ids = await run(makeClient("qobuz", config).getAlbumTrackIds("7"), stub.layer);

    const albumCalls = qobuzCalls(stub.calls, "album/get");
    expect(ids).toEqual(["1", "2"]);
    expect(albumCalls).toHaveLength(1);
    expect(albumCalls[0]?.options?.query).toMatchObject({
      album_id: "7",
      limit: 500,
      offset: 0,
    });
    expect(albumCalls[0]?.options?.headers?.["X-App-Id"]).toBe("app-id");
    expect(albumCalls[0]?.options?.headers?.["album_id"]).toBeUndefined();
  });

  it("envoie les identifiants dans le corps, jamais dans l'url", async () => {
    const config = qobuzConfig({
      useAuthToken: false,
      emailOrUserId: "user@example.com",
      passwordOrToken: "hashed-password",
    });
    const stub = makeHttpStub(
      () => ({ tracks: { items: [] } }),
      () => qobuzLoginResponse(),
      qobuzLoginPayload,
    );

    await run(makeClient("qobuz", config).getAlbumTrackIds("7"), stub.layer);

    const login = qobuzCalls(stub.calls, "user/login")[0];
    expect(login?.body).toMatchObject({
      email: "user@example.com",
      password: "hashed-password",
      app_id: "app-id",
    });
    expect(login?.url).toBe(`${QOBUZ_API}/user/login`);
    expect(login?.options?.query).toBeUndefined();
    expect(JSON.stringify(login?.options ?? {})).not.toContain("hashed-password");
    expect(qobuzCalls(stub.calls, "album/get")[0]?.options?.headers?.["X-User-Auth-Token"]).toBe(
      "uat",
    );
  });

  it("valide le jeton d'authentification par une vraie requête", async () => {
    const config = qobuzConfig();
    const stub = makeHttpStub(
      () => ({ tracks: { items: [{ id: "1" }] } }),
      () => qobuzLoginResponse(),
      qobuzLoginPayload,
    );

    const ids = await run(makeClient("qobuz", config).getAlbumTrackIds("7"), stub.layer);

    const logins = qobuzCalls(stub.calls, "user/login");
    expect(ids).toEqual(["1"]);
    expect(logins).toHaveLength(1);
    expect(logins[0]?.body).toMatchObject({
      user_id: "user",
      user_auth_token: "token",
      app_id: "app-id",
    });
  });

  it("refuse un jeton invalide dès la connexion", async () => {
    const config = qobuzConfig({ passwordOrToken: "expired" });
    const unauthorized = (url: string) =>
      new HttpClientError({ url, status: 401, message: "Unauthorized" });
    const stub = makeHttpStub(() => ({ tracks: { items: [] } }), unauthorized, unauthorized);
    const client = makeClient("qobuz", config);

    const error = await failureOf(client.login, stub.layer);

    expect(error?.message).toBe("Invalid Qobuz credentials");
    expect(qobuzCalls(stub.calls, "user/login")).toHaveLength(1);
    expect(await run(client.isLoggedIn, stub.layer)).toBe(false);
  });

  it("ne laisse aucun secret dans l'erreur sérialisée", async () => {
    const config = qobuzConfig({
      useAuthToken: false,
      emailOrUserId: "user@example.com",
      passwordOrToken: "hashed-password",
    });
    const leaked = (url: string, body: unknown) =>
      new HttpClientError({
        url: `${url}?email=user@example.com&password=hashed-password`,
        status: 503,
        message: `upstream refused ${JSON.stringify(body)}`,
      });
    const stub = makeHttpStub(
      () => ({ tracks: { items: [] } }),
      () => qobuzLoginResponse(),
      leaked,
    );

    const error = await failureOf(makeClient("qobuz", config).login, stub.layer);

    expect(error?.message).toBe("Qobuz login rejected with status 503");
    expect(JSON.stringify({ ...error })).not.toContain("hashed-password");
  });

  it("refuse un compte Qobuz gratuit", async () => {
    const config = qobuzConfig({ useAuthToken: false, passwordOrToken: "hashed-password" });
    const stub = makeHttpStub(
      () => ({ tracks: { items: [] } }),
      () => qobuzLoginResponse(),
      () => ({ user: { credential: { parameters: [] } }, user_auth_token: "uat" }),
    );

    const error = await failureOf(makeClient("qobuz", config).getAlbumTrackIds("7"), stub.layer);

    expect(error?.message).toContain("free accounts");
  });

  it("demande et pagine les pistes d'une playlist", async () => {
    const config = qobuzConfig();
    const page = (start: number, count: number) => ({
      name: "Mix",
      tracks_count: 600,
      tracks: {
        items: Array.from({ length: count }, (_, index) => ({
          id: `${start + index}`,
          streamable: true,
        })),
      },
    });
    const stub = makeHttpStub(
      (_url, options) => {
        const offset = Number(options?.query?.["offset"] ?? 0);
        return offset === 0 ? page(0, 500) : page(500, 100);
      },
      () => qobuzLoginResponse(),
      qobuzLoginPayload,
    );

    const playlist = await run(makeClient("qobuz", config).getPlaylistMetadata("pl"), stub.layer);

    const playlistCalls = qobuzCalls(stub.calls, "playlist/get");
    expect(playlist.trackIds).toHaveLength(600);
    expect(playlistCalls).toHaveLength(2);
    expect(playlistCalls[0]?.options?.query).toMatchObject({
      limit: 500,
      offset: 0,
      extra: "tracks",
    });
    expect(playlistCalls[1]?.options?.query).toMatchObject({ limit: 500, offset: 500 });
  });

  it("plafonne la recherche à la taille de page de l'api", async () => {
    const config = qobuzConfig();
    const stub = makeHttpStub(
      () => ({ albums: { items: [{ id: "1" }], total: 1 } }),
      () => qobuzLoginResponse(),
      qobuzLoginPayload,
    );

    await run(makeClient("qobuz", config).search("album", "blue", 5_000), stub.layer);

    expect(qobuzCalls(stub.calls, "album/search")[0]?.options?.query).toMatchObject({
      query: "blue",
      limit: 500,
      offset: 0,
    });
  });
});

describe("deezer client", () => {
  const gatewayResponse =
    (track: Record<string, unknown>) => (url: string, options?: HttpRequestOptions) => {
      if (url !== "https://www.deezer.com/ajax/gw-light.php") return { data: [], total: 0 };
      if (options?.query?.["method"] === "deezer.getUserData") {
        return {
          results: {
            USER: { USER_ID: 1, OPTIONS: { license_token: "license" } },
            checkForm: "api-token",
          },
        };
      }
      return { results: track };
    };

  const licenseResponse = () => ({
    data: [{ media: [{ sources: [{ url: "https://cdn.example/track" }] }] }],
  });

  it("ne sert jamais un format au-dessus de la qualité demandée", async () => {
    const config = configOf({ deezer: { arl: "arl" } });
    const stub = makeHttpStub(
      gatewayResponse({
        TRACK_TOKEN: "tok",
        FILESIZE_MP3_128: 0,
        FILESIZE_MP3_320: 512,
        FILESIZE_FLAC: 4096,
      }),
      undefined,
      licenseResponse,
    );

    const error = await failureOf(makeClient("deezer", config).getDownloadable("7", 0), stub.layer);

    expect(error?.message).toContain("at or below the requested quality 0");
    expect(stub.calls.filter((call) => call.url.includes("media.deezer.com"))).toHaveLength(0);
  });

  it("choisit le meilleur format sous la limite demandée", async () => {
    const config = configOf({ deezer: { arl: "arl" } });
    const stub = makeHttpStub(
      gatewayResponse({
        TRACK_TOKEN: "tok",
        FILESIZE_MP3_128: 128,
        FILESIZE_MP3_320: 512,
        FILESIZE_FLAC: 0,
      }),
      undefined,
      licenseResponse,
    );

    const downloadable = await run(
      makeClient("deezer", config).getDownloadable("7", 2),
      stub.layer,
    );

    const licensed = stub.calls.find((call) => call.url.includes("media.deezer.com"));
    expect(licensed?.body).toMatchObject({ media: [{ formats: [{ format: "MP3_320" }] }] });
    expect(downloadable.extension).toBe("mp3");
  });

  it("refuse de descendre quand le fallback est désactivé", async () => {
    const config = configOf({ lowerQualityIfNotAvailable: false, deezer: { arl: "arl" } });
    const stub = makeHttpStub(
      gatewayResponse({
        TRACK_TOKEN: "tok",
        FILESIZE_MP3_128: 128,
        FILESIZE_MP3_320: 0,
        FILESIZE_FLAC: 0,
      }),
      undefined,
      licenseResponse,
    );

    const error = await failureOf(makeClient("deezer", config).getDownloadable("7", 2), stub.layer);

    expect(error?.message).toContain("fallback is disabled");
  });

  it("suit toutes les pages d'une discographie", async () => {
    const config = configOf({ deezer: { arl: "arl" } });
    const first = "https://api.deezer.com/artist/9/albums";
    const next = `${first}?limit=300&index=300`;
    const stub = makeHttpStub((url) => {
      if (url === next) {
        return {
          data: Array.from({ length: 300 }, (_, index) => ({ id: 301 + index })),
          total: 600,
        };
      }
      if (url === first) {
        return {
          data: Array.from({ length: 300 }, (_, index) => ({ id: 1 + index })),
          total: 600,
          next,
        };
      }
      return { data: [], total: 0 };
    });

    const ids = await run(makeClient("deezer", config).getArtistAlbumIds("9"), stub.layer);

    expect(ids).toHaveLength(600);
    expect(ids[0]).toBe("1");
    expect(ids[599]).toBe("600");
    expect(stub.calls.map((call) => call.url)).toEqual([first, next]);
  });

  it("suit aussi les pages d'une playlist", async () => {
    const config = configOf({ deezer: { arl: "arl" } });
    const tracks = "https://api.deezer.com/playlist/3/tracks";
    const next = `${tracks}?limit=300&index=300`;
    const stub = makeHttpStub((url) => {
      if (url === next) return { data: [{ id: "301" }], total: 301 };
      if (url === tracks) {
        return {
          data: Array.from({ length: 300 }, (_, index) => ({ id: `${index + 1}` })),
          total: 301,
          next,
        };
      }
      return { id: 3, title: "Mix", picture_xl: "https://cdn.example/cover.jpg" };
    });

    const playlist = await run(makeClient("deezer", config).getPlaylistMetadata("3"), stub.layer);

    expect(playlist.name).toBe("Mix");
    expect(playlist.trackIds).toHaveLength(301);
    expect(stub.calls.map((call) => call.url)).toEqual([
      "https://api.deezer.com/playlist/3",
      tracks,
      next,
    ]);
  });

  it("suit aussi les pages des pistes d'un album", async () => {
    const config = configOf({ deezer: { arl: "arl" } });
    const first = "https://api.deezer.com/album/5/tracks";
    const next = `${first}?limit=300&index=300`;
    const stub = makeHttpStub((url) => {
      if (url === next) return { data: [{ id: "301" }], total: 301 };
      if (url === first) {
        return {
          data: Array.from({ length: 300 }, (_, index) => ({ id: `${index + 1}` })),
          total: 301,
          next,
        };
      }
      return { data: [], total: 0 };
    });

    const ids = await run(makeClient("deezer", config).getAlbumTrackIds("5"), stub.layer);

    expect(ids).toHaveLength(301);
    expect(ids[300]).toBe("301");
    expect(stub.calls.map((call) => call.url)).toEqual([first, next]);
  });

  it("arrête une pagination qui renvoie toujours la même page", async () => {
    const config = configOf({ deezer: { arl: "arl" } });
    const first = "https://api.deezer.com/artist/9/albums";
    const looped = `${first}?limit=300&index=300`;
    const stub = makeHttpStub((url) =>
      url === first
        ? { data: [{ id: 1 }], total: 10_000, next: looped }
        : { data: [{ id: 2 }], total: 10_000, next: looped },
    );

    const error = await failureOf(makeClient("deezer", config).getArtistAlbumIds("9"), stub.layer);

    expect(error?.message).toContain("exceeded 40 pages");
    expect(stub.calls).toHaveLength(40);
  });

  it("plafonne la recherche à sa taille de page", async () => {
    const config = configOf({ deezer: { arl: "arl" } });
    const stub = makeHttpStub(() => ({ data: [], total: 0 }));

    await run(makeClient("deezer", config).search("track", "blue", 5_000), stub.layer);

    expect(stub.calls[0]?.options?.query).toMatchObject({ q: "blue", limit: 300 });
  });

  it("relit les identifiants quand la configuration change", async () => {
    const cookies: Array<string> = [];
    const stub = makeHttpStub(
      (_url, options) => {
        if (options?.query?.["method"] === "deezer.getUserData") {
          cookies.push(String(options.headers?.["Cookie"]));
          return {
            results: {
              USER: { USER_ID: 1, OPTIONS: { license_token: "license" } },
              checkForm: "api-token",
            },
          };
        }
        return {
          results: {
            TRACK_TOKEN: "tok",
            FILESIZE_MP3_128: 128,
            FILESIZE_MP3_320: 0,
            FILESIZE_FLAC: 0,
          },
        };
      },
      undefined,
      licenseResponse,
    );

    for (const arl of ["arl-first", "arl-second"]) {
      const config = configOf({ deezer: { arl } });
      const downloadable = await run(
        makeClient("deezer", config).getDownloadable("7", 1),
        stub.layer,
      );
      expect(downloadable.extension).toBe("mp3");
    }

    expect(cookies).toEqual(["arl=arl-first", "arl=arl-second"]);
  });

  it("résout un lien dynamique Deezer", async () => {
    const stub = makeHtmlStub('<a href="https://www.deezer.com/fr/album/12345">x</a>');

    const resolved = await run(
      makeClient("deezer", configOf({ deezer: { arl: "arl" } })).resolveUrl(
        "https://dzr.page.link/abc",
      ),
      stub.layer,
    );

    expect(resolved).toEqual({ kind: "album", id: "12345" });
  });

  it("refuse un lien Deezer embarqué dans le chemin d'un autre hôte", async () => {
    const stub = makeHtmlStub("https://evil.test/https://www.deezer.com/fr/album/12345");

    const error = await failureOf(
      makeClient("deezer", configOf({ deezer: { arl: "arl" } })).resolveUrl(
        "https://dzr.page.link/abc",
      ),
      stub.layer,
    );

    expect(error?.message).toBe("Could not resolve dynamic link");
  });
});

describe("tidal client", () => {
  it("unwraps the item envelope and follows pagination", async () => {
    const config = configOf({
      tidal: {
        userId: "user",
        countryCode: "FR",
        accessToken: "token",
        refreshToken: "refresh",
        tokenExpiry: futureExpiry(),
      },
    });
    const stub = makeHttpStub((url, options) => {
      if (url === "https://api.tidal.com/v1/sessions") {
        return { status: 200, userId: "user", countryCode: "FR" };
      }
      const offset = Number(options?.query?.["offset"] ?? 0);
      return offset === 0
        ? { items: [{ item: { id: 1 } }, { item: { id: 2 } }], totalNumberOfItems: 3 }
        : { items: [{ item: { id: 3 } }], totalNumberOfItems: 3 };
    });

    const ids = await run(makeClient("tidal", config).getAlbumTrackIds("42"), stub.layer);

    const apiCalls = stub.calls.filter((call) => !call.url.includes("/sessions"));
    expect(ids).toEqual(["1", "2", "3"]);
    expect(apiCalls[0]?.url).toBe("https://api.tidalhifi.com/v1/albums/42/items");
    expect(apiCalls[0]?.options?.query).toMatchObject({
      countryCode: "FR",
      limit: 100,
      offset: 0,
    });
    expect(apiCalls[1]?.options?.query).toMatchObject({ offset: 100 });
  });

  it("includes eps and singles in an artist discography", async () => {
    const config = configOf({
      tidal: {
        userId: "user",
        countryCode: "US",
        accessToken: "token",
        refreshToken: "refresh",
        tokenExpiry: futureExpiry(),
      },
    });
    const stub = makeHttpStub((url, options) =>
      url === "https://api.tidal.com/v1/sessions"
        ? { status: 200, userId: "user", countryCode: "US" }
        : options?.query?.["filter"] === "EPSANDSINGLES"
          ? { items: [{ id: 2 }], totalNumberOfItems: 1 }
          : { items: [{ id: 1 }], totalNumberOfItems: 1 },
    );

    const ids = await run(makeClient("tidal", config).getArtistAlbumIds("9"), stub.layer);

    expect(ids).toEqual(["1", "2"]);
  });

  it("adopte le pays de la session Tidal plutôt que celui de la config", async () => {
    const config = configOf({
      tidal: {
        userId: "user",
        countryCode: "US",
        accessToken: "token",
        refreshToken: "refresh",
        tokenExpiry: futureExpiry(),
      },
    });
    const stub = makeHttpStub((url) =>
      url === "https://api.tidal.com/v1/sessions"
        ? { status: 200, userId: "user", countryCode: "FR" }
        : { items: [], totalNumberOfItems: 0 },
    );

    await run(makeClient("tidal", config).getAlbumTrackIds("42"), stub.layer);

    const apiCall = stub.calls.find((call) => !call.url.includes("/sessions"));
    expect(apiCall?.options?.query).toMatchObject({ countryCode: "FR" });
  });

  it("refuse une session qui n'appartient pas à l'utilisateur configuré", async () => {
    const config = configOf({
      tidal: {
        userId: "user",
        countryCode: "US",
        accessToken: "token",
        refreshToken: "refresh",
        tokenExpiry: futureExpiry(),
      },
    });
    const stub = makeHttpStub((url) =>
      url === "https://api.tidal.com/v1/sessions"
        ? { status: 200, userId: "someone-else", countryCode: "FR" }
        : { items: [], totalNumberOfItems: 0 },
    );

    await expect(
      run(makeClient("tidal", config).getAlbumTrackIds("42"), stub.layer),
    ).rejects.toThrow(/mismatch/);
  });

  const tidalConfig = (overrides: Record<string, unknown> = {}) =>
    configOf({
      tidal: {
        userId: "user",
        countryCode: "FR",
        accessToken: "token",
        refreshToken: "refresh",
        tokenExpiry: futureExpiry(),
      },
      ...overrides,
    });

  const manifestFor = (codec: string): string =>
    Buffer.from(
      JSON.stringify({
        urls: [`https://cdn.example/${codec}`],
        codecs: codec,
        encryptionType: "NONE",
      }),
    ).toString("base64");

  const tidalPlaybackStub = (availability: (audioquality: string) => unknown) => {
    const calls: Array<string> = [];
    const stub = makeHttpStub((url, options) => {
      if (url === "https://api.tidal.com/v1/sessions") {
        return { status: 200, userId: "user", countryCode: "FR" };
      }
      const audioquality = String(options?.query?.["audioquality"] ?? "");
      calls.push(audioquality);
      return availability(audioquality);
    });
    return { calls, layer: stub.layer };
  };

  it("ne demande jamais une qualité au-dessus de la demande", async () => {
    const stub = tidalPlaybackStub(() => ({ manifest: manifestFor("flac") }));

    const downloadable = await run(
      makeClient("tidal", tidalConfig()).getDownloadable("7", 1),
      stub.layer,
    );

    expect(downloadable.url).toBe("https://cdn.example/flac");
    expect(stub.calls).toEqual(["HIGH"]);
  });

  it("descend d'une qualité quand celle demandée n'est pas disponible", async () => {
    const stub = tidalPlaybackStub((audioquality) =>
      audioquality === "LOSSLESS" ? { manifest: manifestFor("flac") } : { userMessage: "denied" },
    );

    const downloadable = await run(
      makeClient("tidal", tidalConfig()).getDownloadable("7", 3),
      stub.layer,
    );

    expect(downloadable.url).toBe("https://cdn.example/flac");
    expect(stub.calls).toEqual(["HI_RES", "LOSSLESS"]);
  });

  it("refuse de descendre quand le fallback est désactivé", async () => {
    const stub = tidalPlaybackStub(() => ({ userMessage: "denied" }));

    const error = await failureOf(
      makeClient("tidal", tidalConfig({ lowerQualityIfNotAvailable: false })).getDownloadable(
        "7",
        3,
      ),
      stub.layer,
    );

    expect(error?.message).toBe("denied");
    expect(stub.calls).toEqual(["HI_RES"]);
  });
});

describe("soundcloud client", () => {
  it("requests an absolute transcoding url without prefixing the api base", async () => {
    const config = configOf({ soundcloud: { clientId: "client", appVersion: "1234" } });
    const transcoding = "https://api-v2.soundcloud.com/media/sound/track/stream/progressive";
    const stub = makeHttpStub((url) => {
      if (url !== transcoding) throw new Error(`unexpected url ${url}`);
      return { url: "https://cdn.example/track.mp3" };
    });

    const downloadable = await run(
      makeClient("soundcloud", config).getDownloadable(`9|${transcoding}`, 0),
      stub.layer,
    );

    expect(downloadable.url).toBe("https://cdn.example/track.mp3");
    expect(downloadable.extension).toBe("mp3");
    expect(stub.calls[0]?.url).toBe(transcoding);
  });
});
