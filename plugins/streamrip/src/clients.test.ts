import { describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import {
  HttpClient,
  HttpClientError,
  type HttpClientShape,
  type HttpRequestOptions,
} from "./http-client.ts";
import { makeClient } from "./clients.ts";
import { decodeConfig } from "./config.ts";

interface Call {
  readonly url: string;
  readonly options?: HttpRequestOptions;
}

const notFound = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 404, message: "not stubbed" });

const makeHttpStub = (
  handler: (url: string, options?: HttpRequestOptions) => unknown,
  getHandler?: (url: string, options?: HttpRequestOptions) => Response | HttpClientError,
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
    getText: (url) => Effect.fail(notFound(url)),
    post: (url) => Effect.fail(notFound(url)),
    postForm: (url) => Effect.fail(notFound(url)),
    postJsonValue: (url, _body, options) => shape.getJsonValue(url, options),
    downloadToFile: () => Effect.succeed(0),
    head: () => Effect.succeed(0),
  };
  return { calls, layer: Layer.succeed(HttpClient, HttpClient.of(shape)) };
};

const run = <A>(effect: Effect.Effect<A, unknown, HttpClient>, layer: Layer.Layer<HttpClient>) =>
  Effect.runPromise(Effect.provide(effect, layer));

const futureExpiry = (): string => String(Math.floor(Date.now() / 1000) + 100_000);

describe("qobuz client", () => {
  it("sends album_id as a query parameter, never as a header", async () => {
    const config = decodeConfig(
      {
        qobuz: {
          useAuthToken: true,
          emailOrUserId: "user",
          passwordOrToken: "token",
          appId: "app-id",
          secrets: ["secret"],
        },
      },
      "/tmp/streamrip",
    );
    const stub = makeHttpStub(() => ({ tracks: { items: [{ id: "1" }, { id: "2" }] } }));

    const ids = await run(makeClient("qobuz", config).getAlbumTrackIds("7"), stub.layer);

    expect(ids).toEqual(["1", "2"]);
    expect(stub.calls[0]?.url).toBe("https://www.qobuz.com/api.json/0.2/album/get");
    expect(stub.calls[0]?.options?.query).toMatchObject({
      album_id: "7",
      limit: 500,
      offset: 0,
    });
    expect(stub.calls[0]?.options?.headers?.["X-App-Id"]).toBe("app-id");
    expect(stub.calls[0]?.options?.headers?.["album_id"]).toBeUndefined();
  });

  it("échange les identifiants contre un jeton via user/login", async () => {
    const config = decodeConfig(
      {
        qobuz: {
          useAuthToken: false,
          emailOrUserId: "user@example.com",
          passwordOrToken: "hashed-password",
          appId: "app-id",
          secrets: ["secret"],
        },
      },
      "/tmp/streamrip",
    );
    const logins: Array<Call> = [];
    const stub = makeHttpStub(
      () => ({ tracks: { items: [] } }),
      (url, options) => {
        logins.push(options === undefined ? { url } : { url, options });
        return new Response(
          JSON.stringify({ user: { credential: { parameters: [{}] } }, user_auth_token: "uat" }),
          { status: 200 },
        );
      },
    );

    await run(makeClient("qobuz", config).getAlbumTrackIds("7"), stub.layer);

    expect(logins[0]?.url).toBe("https://www.qobuz.com/api.json/0.2/user/login");
    expect(logins[0]?.options?.query).toMatchObject({
      email: "user@example.com",
      password: "hashed-password",
      app_id: "app-id",
    });
    expect(stub.calls[0]?.options?.headers?.["X-User-Auth-Token"]).toBe("uat");
  });

  it("refuse un compte Qobuz gratuit", async () => {
    const config = decodeConfig(
      {
        qobuz: {
          useAuthToken: false,
          emailOrUserId: "user@example.com",
          passwordOrToken: "hashed-password",
          appId: "app-id",
          secrets: ["secret"],
        },
      },
      "/tmp/streamrip",
    );
    const stub = makeHttpStub(
      () => ({ tracks: { items: [] } }),
      () =>
        new Response(
          JSON.stringify({ user: { credential: { parameters: [] } }, user_auth_token: "uat" }),
          { status: 200 },
        ),
    );

    const error = await run(makeClient("qobuz", config).getAlbumTrackIds("7"), stub.layer).then(
      () => null,
      (failure: { message: string }) => failure,
    );

    expect(error?.message).toContain("free accounts");
  });

  it("demande et pagine les pistes d'une playlist", async () => {
    const config = decodeConfig(
      {
        qobuz: {
          useAuthToken: true,
          emailOrUserId: "user",
          passwordOrToken: "token",
          appId: "app-id",
          secrets: ["secret"],
        },
      },
      "/tmp/streamrip",
    );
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
    const stub = makeHttpStub((_url, options) => {
      const offset = Number(options?.query?.["offset"] ?? 0);
      return offset === 0 ? page(0, 500) : page(500, 100);
    });

    const playlist = await run(makeClient("qobuz", config).getPlaylistMetadata("pl"), stub.layer);

    expect(playlist.trackIds).toHaveLength(600);
    expect(stub.calls[0]?.options?.query).toMatchObject({
      limit: 500,
      offset: 0,
      extra: "tracks",
    });
    expect(stub.calls[1]?.options?.query).toMatchObject({ limit: 500, offset: 500 });
  });
});

describe("tidal client", () => {
  it("unwraps the item envelope and follows pagination", async () => {
    const config = decodeConfig(
      {
        tidal: {
          userId: "user",
          countryCode: "FR",
          accessToken: "token",
          refreshToken: "refresh",
          tokenExpiry: futureExpiry(),
        },
      },
      "/tmp/streamrip",
    );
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
    const config = decodeConfig(
      {
        tidal: {
          userId: "user",
          countryCode: "US",
          accessToken: "token",
          refreshToken: "refresh",
          tokenExpiry: futureExpiry(),
        },
      },
      "/tmp/streamrip",
    );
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
    const config = decodeConfig(
      {
        tidal: {
          userId: "user",
          countryCode: "US",
          accessToken: "token",
          refreshToken: "refresh",
          tokenExpiry: futureExpiry(),
        },
      },
      "/tmp/streamrip",
    );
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
    const config = decodeConfig(
      {
        tidal: {
          userId: "user",
          countryCode: "US",
          accessToken: "token",
          refreshToken: "refresh",
          tokenExpiry: futureExpiry(),
        },
      },
      "/tmp/streamrip",
    );
    const stub = makeHttpStub((url) =>
      url === "https://api.tidal.com/v1/sessions"
        ? { status: 200, userId: "someone-else", countryCode: "FR" }
        : { items: [], totalNumberOfItems: 0 },
    );

    await expect(
      run(makeClient("tidal", config).getAlbumTrackIds("42"), stub.layer),
    ).rejects.toThrow(/mismatch/);
  });
});

describe("soundcloud client", () => {
  it("requests an absolute transcoding url without prefixing the api base", async () => {
    const config = decodeConfig(
      { soundcloud: { clientId: "client", appVersion: "1234" } },
      "/tmp/streamrip",
    );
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
