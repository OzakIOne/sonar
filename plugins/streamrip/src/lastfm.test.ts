import { describe, expect, it } from "vitest";
import { Effect, Layer, Schema } from "effect";
import { readFileSync } from "node:fs";
import {
  HttpClient,
  HttpClientError,
  type HttpClientShape,
  type HttpRequestOptions,
} from "./http-client.ts";
import { DownloadDb, type DownloadDbShape, type DownloadKey } from "./database.ts";
import { lastfmToDownloadIds, scrapeLastfmPlaylist, searchLastfmTracks } from "./lastfm.ts";
import { defaultConfig, defaultDeezerCredentials, type StreamripConfig } from "./types.ts";

const playlistFixture = readFileSync(
  new URL("./__fixtures__/lastfm-playlist.html", import.meta.url),
  "utf8",
);

const notFound = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 404, message: "not stubbed" });

const transient = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 503, message: "upstream unavailable" });

const rateLimited = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 429, message: "slow down" });

const trackItem = (title: string, artist: string): string =>
  `<div title="${title}" class="playlisting-playlist-item__track-name"></div>` +
  `<div title="${artist}" class="playlisting-playlist-item__artist-name"></div>`;

const titleItem = (title: string): string =>
  `<div title="${title}" class="playlisting-playlist-item__track-name"></div>`;

const artistItem = (artist: string): string =>
  `<div title="${artist}" class="playlisting-playlist-item__artist-name"></div>`;

const pageWith = (items: ReadonlyArray<string>, lastPage: number): string => `
<html><body>
<h1 class="playlisting-playlist-header-title">Road Trip</h1>
${items.join("\n")}
${Array.from({ length: lastPage }, (_, index) => `<a href="?page=${index + 1}">${index + 1}</a>`).join("")}
</body></html>`;

const page = (title: string, artist: string, lastPage: number): string =>
  pageWith([trackItem(title, artist)], lastPage);

type StubPage = string | HttpClientError | undefined;

const makeHttpStub = (
  pages: (url: string) => StubPage,
  json?: (url: string, options?: HttpRequestOptions) => unknown,
) => {
  const calls: Array<string> = [];
  const shape: HttpClientShape = {
    get: (url) => Effect.fail(notFound(url)),
    getJsonValue: (url, options) =>
      Effect.suspend(() =>
        json === undefined
          ? Effect.fail(notFound(url))
          : Effect.succeed(Schema.decodeUnknownSync(Schema.Json)(json(url, options))),
      ),
    getText: (url: string, _options?: HttpRequestOptions) =>
      Effect.suspend(() => {
        calls.push(url);
        const body = pages(url);
        if (body === undefined) return Effect.fail(notFound(url));
        return typeof body === "string" ? Effect.succeed(body) : Effect.fail(body);
      }),
    post: (input) => Effect.fail(notFound(input.url)),
    postForm: (input) => Effect.fail(notFound(input.url)),
    postJsonValue: (input) => Effect.fail(notFound(input.url)),
    downloadToFile: () => Effect.succeed(0),
    head: () => Effect.succeed(0),
  };
  return { calls, layer: Layer.succeed(HttpClient, HttpClient.of(shape)) };
};

const makeDbStub = () => {
  const marked: Array<DownloadKey> = [];
  const shape: DownloadDbShape = {
    isDownloaded: () => Effect.succeed(false),
    markDownloaded: () => Effect.void,
    removeDownloaded: () => Effect.void,
    markFailed: (item: DownloadKey) =>
      Effect.sync(() => {
        marked.push(item);
      }),
    removeFailed: () => Effect.succeed(0),
    listDownloaded: Effect.succeed([]),
    listFailed: Effect.succeed([]),
    listQuarantined: Effect.succeed([]),
    clearDownloaded: Effect.void,
    clearFailed: Effect.void,
  };
  return { marked, layer: Layer.succeed(DownloadDb, DownloadDb.of(shape)) };
};

const deezerConfig = (): StreamripConfig => ({
  ...defaultConfig("/tmp/streamrip-test"),
  deezer: { ...defaultDeezerCredentials, arl: "test-arl" },
});

const deezerSearchStub = (input: {
  readonly html: string;
  readonly matches: (query: string) => unknown;
}) =>
  makeHttpStub(
    () => input.html,
    (_url, options) => {
      const query = options?.query?.q;
      return input.matches(typeof query === "string" ? query : "");
    },
  );

const base = "https://www.last.fm/user/clem/playlists/road-trip";

describe("scrapeLastfmPlaylist", () => {
  it("reads a real page whose cells carry the title on a nested link, only text, and single-quoted classes", async () => {
    const stub = makeHttpStub((url) => (url === base ? playlistFixture : undefined));
    const result = await Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer));
    expect(result.name).toBe("Road Trip");
    expect(result.tracks).toEqual([
      { title: "Dreams", artist: "Fleetwood Mac" },
      { title: "The Chain", artist: "Fleetwood Mac" },
    ]);
    expect(stub.calls).toEqual([base]);
  });

  it("walks every advertised page instead of jumping to the last one", async () => {
    const byPage: Record<string, string> = {
      [base]: page("First", "A", 3),
      [`${base}?page=2`]: page("Second", "B", 3),
      [`${base}?page=3`]: page("Third", "C", 0),
    };
    const stub = makeHttpStub((url) => byPage[url]);
    const result = await Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer));
    expect(result.tracks).toHaveLength(3);
    expect(result.tracks.map((track) => track.title)).toEqual(["First", "Second", "Third"]);
    expect(stub.calls).toEqual([base, `${base}?page=2`, `${base}?page=3`]);
  });

  it("keeps two entries that share a title and an artist", async () => {
    const stub = makeHttpStub(() =>
      pageWith([trackItem("Dreams", "Fleetwood Mac"), trackItem("Dreams", "Fleetwood Mac")], 1),
    );
    const result = await Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer));
    expect(result.tracks).toEqual([
      { title: "Dreams", artist: "Fleetwood Mac" },
      { title: "Dreams", artist: "Fleetwood Mac" },
    ]);
  });

  it("fails when a page announces more pages but lists no track", async () => {
    const byPage: Record<string, string> = {
      [base]: page("Only", "A", 2),
      [`${base}?page=2`]: pageWith([], 5),
    };
    const stub = makeHttpStub((url) => byPage[url]);
    await expect(
      Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer)),
    ).rejects.toThrow(/announces page 5/);
    expect(stub.calls).toEqual([base, `${base}?page=2`]);
  });

  it("fails on a page that only repeats entries already read", async () => {
    const stub = makeHttpStub(() => page("Dreams", "Fleetwood Mac", 3));
    await expect(
      Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer)),
    ).rejects.toThrow(/no new track but announces page 3/);
    expect(stub.calls).toEqual([base, `${base}?page=2`]);
  });

  it("fails when the page has no track at all", async () => {
    const stub = makeHttpStub((url) =>
      url === base ? "<html><body>nothing</body></html>" : undefined,
    );
    await expect(
      Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer)),
    ).rejects.toThrow(/No tracks found/);
  });

  it("pairs each entry on its own when an item loses its artist", async () => {
    const stub = makeHttpStub(() =>
      pageWith(
        [
          trackItem("Dreams", "Fleetwood Mac"),
          titleItem("Rumours"),
          trackItem("Sara", "Fleetwood Mac"),
        ],
        1,
      ),
    );
    await expect(
      Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer)),
    ).rejects.toThrow(/Rumours/);
  });

  it("refuses an artist that has no title", async () => {
    const stub = makeHttpStub(() =>
      pageWith([artistItem("Fleetwood Mac"), trackItem("Dreams", "Fleetwood Mac")], 1),
    );
    await expect(
      Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer)),
    ).rejects.toThrow(/without both a title and an artist/);
  });

  it("retries a transient page failure", async () => {
    let attempts = 0;
    const stub = makeHttpStub((url) => {
      attempts += 1;
      return attempts === 1 ? transient(url) : page("Only", "A", 1);
    });
    const result = await Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer));
    expect(result.tracks).toHaveLength(1);
    expect(stub.calls).toHaveLength(2);
  });

  it("retries a rate-limited page", async () => {
    let attempts = 0;
    const stub = makeHttpStub((url) => {
      attempts += 1;
      return attempts === 1 ? rateLimited(url) : page("Only", "A", 1);
    });
    const result = await Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer));
    expect(result.tracks).toHaveLength(1);
    expect(stub.calls).toHaveLength(2);
  });

  it("does not retry a page that answers 404", async () => {
    const stub = makeHttpStub(() => undefined);
    await expect(
      Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer)),
    ).rejects.toThrow(/Failed to fetch/);
    expect(stub.calls).toHaveLength(1);
  });

  it("bounds retries when every attempt is transient", async () => {
    const stub = makeHttpStub((url) => transient(url));
    await expect(
      Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer)),
    ).rejects.toThrow(/Failed to fetch/);
    expect(stub.calls).toHaveLength(3);
  });

  it("refuses to return a truncated playlist when the track cap is hit", async () => {
    const items = Array.from({ length: 5000 }, (_, index) => trackItem(`T${index}`, `A${index}`));
    const stub = makeHttpStub(() => pageWith(items, 2));
    await expect(
      Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer)),
    ).rejects.toThrow(/truncated playlist/);
    expect(stub.calls).toHaveLength(1);
  });
});

describe("searchLastfmTracks", () => {
  const twoTracks = pageWith(
    [trackItem("Dreams", "Fleetwood Mac"), trackItem("Rumours", "Nobody")],
    1,
  );

  it("reports an unresolved track in the failures and writes no failed download", async () => {
    const stub = deezerSearchStub({
      html: twoTracks,
      matches: (query) =>
        query === "Dreams Fleetwood Mac"
          ? { data: [{ id: 111, title: "Dreams", artist: { name: "Fleetwood Mac" } }] }
          : { data: [] },
    });
    const db = makeDbStub();
    const result = await Effect.runPromise(
      Effect.provide(
        searchLastfmTracks({ playlistUrl: base, config: deezerConfig(), searchSource: "deezer" }),
        Layer.merge(stub.layer, db.layer),
      ),
    );
    expect(result.failures).toEqual([
      {
        query: "Rumours Nobody",
        title: "Rumours",
        artist: "Nobody",
        source: "deezer",
        message: 'deezer returned no match for "Rumours Nobody"',
      },
    ]);
    expect(db.marked).toEqual([]);
    expect(
      result.resolved.flatMap((entry) => (entry.result === null ? [] : [entry.result.id])),
    ).toEqual(["111"]);
  });

  it("surfaces a global outage instead of reporting missing tracks", async () => {
    const stub = deezerSearchStub({ html: twoTracks, matches: () => ({ data: [] }) });
    const db = makeDbStub();
    await expect(
      Effect.runPromise(
        Effect.provide(
          searchLastfmTracks({ playlistUrl: base, config: deezerConfig(), searchSource: "deezer" }),
          Layer.merge(stub.layer, db.layer),
        ),
      ),
    ).rejects.toThrow(/None of the 2 last\.fm tracks could be resolved/);
    expect(db.marked).toEqual([]);
  });
});

describe("lastfmToDownloadIds", () => {
  const twoTracks = pageWith(
    [trackItem("Dreams", "Fleetwood Mac"), trackItem("Rumours", "Nobody")],
    1,
  );

  it("counts the failed tracks alongside the resolved ids", async () => {
    const stub = deezerSearchStub({
      html: twoTracks,
      matches: (query) =>
        query === "Dreams Fleetwood Mac"
          ? { data: [{ id: 111, title: "Dreams", artist: { name: "Fleetwood Mac" } }] }
          : { data: [] },
    });
    const db = makeDbStub();
    const result = await Effect.runPromise(
      Effect.provide(
        lastfmToDownloadIds({ playlistUrl: base, config: deezerConfig(), searchSource: "deezer" }),
        Layer.merge(stub.layer, db.layer),
      ),
    );
    expect(result).toEqual({
      name: "Road Trip",
      tracks: [{ id: "111", source: "deezer" }],
      failed: 1,
    });
    expect(db.marked).toEqual([]);
  });
});
