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

const makeHttpStub = (handler: (url: string, options?: HttpRequestOptions) => unknown) => {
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
    get: (url) => Effect.fail(notFound(url)),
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
    const stub = makeHttpStub((_url, options) => {
      const offset = Number(options?.query?.["offset"] ?? 0);
      return offset === 0
        ? { items: [{ item: { id: 1 } }, { item: { id: 2 } }], totalNumberOfItems: 3 }
        : { items: [{ item: { id: 3 } }], totalNumberOfItems: 3 };
    });

    const ids = await run(makeClient("tidal", config).getAlbumTrackIds("42"), stub.layer);

    expect(ids).toEqual(["1", "2", "3"]);
    expect(stub.calls[0]?.url).toBe("https://api.tidalhifi.com/v1/albums/42/items");
    expect(stub.calls[0]?.options?.query).toMatchObject({
      countryCode: "FR",
      limit: 100,
      offset: 0,
    });
    expect(stub.calls[1]?.options?.query).toMatchObject({ offset: 100 });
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
    const stub = makeHttpStub((_url, options) =>
      options?.query?.["filter"] === "EPSANDSINGLES"
        ? { items: [{ id: 2 }], totalNumberOfItems: 1 }
        : { items: [{ id: 1 }], totalNumberOfItems: 1 },
    );

    const ids = await run(makeClient("tidal", config).getArtistAlbumIds("9"), stub.layer);

    expect(ids).toEqual(["1", "2"]);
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
