import { describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import {
  HttpClient,
  HttpClientError,
  type HttpClientShape,
  type HttpRequestOptions,
} from "./http-client.ts";
import { scrapeLastfmPlaylist } from "./lastfm.ts";

const notFound = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 404, message: "not stubbed" });

const page = (title: string, artist: string, lastPage: number): string => `
<html><body>
<h1 class="playlisting-playlist-header-title">Road Trip</h1>
<div title="${title}" class="playlisting-playlist-item__track-name"></div>
<div title="${artist}" class="playlisting-playlist-item__artist-name"></div>
${Array.from({ length: lastPage }, (_, index) => `<a href="?page=${index + 1}">${index + 1}</a>`).join("")}
</body></html>`;

const makeHttpStub = (pages: (url: string) => string | undefined) => {
  const calls: Array<string> = [];
  const shape: HttpClientShape = {
    get: (url) => Effect.fail(notFound(url)),
    getJsonValue: (url) => Effect.fail(notFound(url)),
    getJson: (url) => Effect.fail(notFound(url)),
    getText: (url: string, _options?: HttpRequestOptions) => {
      calls.push(url);
      const html = pages(url);
      return html === undefined ? Effect.fail(notFound(url)) : Effect.succeed(html);
    },
    post: (url) => Effect.fail(notFound(url)),
    postForm: (url) => Effect.fail(notFound(url)),
    postJsonValue: (url) => Effect.fail(notFound(url)),
    downloadToFile: () => Effect.succeed(0),
    head: () => Effect.succeed(0),
  };
  return { calls, layer: Layer.succeed(HttpClient, HttpClient.of(shape)) };
};

const base = "https://www.last.fm/user/clem/playlists/road-trip";

describe("scrapeLastfmPlaylist", () => {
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

  it("stops and dedupes when a page repeats nothing new", async () => {
    const byPage: Record<string, string> = {
      [base]: page("Only", "A", 5),
      [`${base}?page=2`]: page("Only", "A", 5),
    };
    const stub = makeHttpStub((url) => byPage[url]);
    const result = await Effect.runPromise(Effect.provide(scrapeLastfmPlaylist(base), stub.layer));
    expect(result.tracks).toHaveLength(1);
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
});
