import { describe, expect, it } from "vitest";
import { Effect, Layer, Logger } from "effect";
import { access, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadArtwork, makeArtworkTempDir, pickCover, removeArtworkTempDir } from "./artwork.ts";
import { HttpClient, HttpClientError, type HttpClientShape } from "./http-client.ts";
import type { CoverEntry, StreamripConfig } from "./types.ts";

const covers: ReadonlyArray<CoverEntry> = [
  { size: "thumbnail", url: "thumb", path: null },
  { size: "large", url: "large", path: null },
  { size: "original", url: "original", path: null },
];

describe("pickCover", () => {
  it("returns the requested size when present", () => {
    expect(pickCover(covers, "large")?.url).toBe("large");
  });

  it("falls back to the largest available size", () => {
    expect(pickCover(covers, "small")?.url).toBe("original");
  });

  it("ignores covers without a url", () => {
    expect(
      pickCover(
        [
          { size: "original", url: null, path: null },
          { size: "small", url: "small", path: null },
        ],
        "original",
      )?.url,
    ).toBe("small");
  });

  it("returns null when nothing is available", () => {
    expect(pickCover([], "large")).toBeNull();
  });
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

const notStubbed = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 404, message: "not stubbed" });

const stubClient = (writes: Array<string>): Layer.Layer<HttpClient> => {
  const shape: HttpClientShape = {
    get: (url) => Effect.fail(notStubbed(url)),
    getText: (url) => Effect.fail(notStubbed(url)),
    post: (url) => Effect.fail(notStubbed(url)),
    postForm: (url) => Effect.fail(notStubbed(url)),
    postJsonValue: (url) => Effect.fail(notStubbed(url)),
    getJsonValue: (url) => Effect.fail(notStubbed(url)),
    getJson: (url) => Effect.fail(notStubbed(url)),
    head: () => Effect.succeed(0),
    downloadToFile: (url, path) =>
      Effect.promise(async () => {
        writes.push(url);
        await writeFile(path, JPEG);
        return JPEG.byteLength;
      }),
  };
  return Layer.succeed(HttpClient, HttpClient.of(shape));
};

const failingClient = (error: HttpClientError): Layer.Layer<HttpClient> => {
  const shape: HttpClientShape = {
    get: (url) => Effect.fail(notStubbed(url)),
    getText: (url) => Effect.fail(notStubbed(url)),
    post: (url) => Effect.fail(notStubbed(url)),
    postForm: (url) => Effect.fail(notStubbed(url)),
    postJsonValue: (url) => Effect.fail(notStubbed(url)),
    getJsonValue: (url) => Effect.fail(notStubbed(url)),
    getJson: (url) => Effect.fail(notStubbed(url)),
    head: () => Effect.succeed(0),
    downloadToFile: () => Effect.fail(error),
  };
  return Layer.succeed(HttpClient, HttpClient.of(shape));
};

const captureLogger = (lines: Array<string>) =>
  Logger.make((options) => {
    lines.push(String(options.message));
  });

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const remoteCovers: ReadonlyArray<CoverEntry> = [
  { size: "large", url: "https://img.test/cover.jpg", path: null },
];

const artworkConfig = (
  overrides: Partial<StreamripConfig["artwork"]> = {},
): StreamripConfig["artwork"] => ({
  embed: true,
  embedSize: "large",
  embedMaxWidth: -1,
  saveArtwork: true,
  savedMaxWidth: -1,
  ...overrides,
});

const withFolder = async <A>(run: (folder: string) => Promise<A>): Promise<A> => {
  const folder = await mkdtemp(join(tmpdir(), "streamrip-artwork-test-"));
  try {
    return await run(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

describe("downloadArtwork", () => {
  it("crée un dossier temporaire unique par appel et le supprime", async () => {
    const first = await Effect.runPromise(makeArtworkTempDir());
    const second = await Effect.runPromise(makeArtworkTempDir());

    expect(first).not.toBe(second);
    expect(await exists(first)).toBe(true);

    await Effect.runPromise(removeArtworkTempDir(first));
    await Effect.runPromise(removeArtworkTempDir(second));
    expect(await exists(first)).toBe(false);
    expect(await exists(second)).toBe(false);
  });

  it("embarque la pochette depuis un dossier propre à l'appel", async () => {
    await withFolder(async (folder) => {
      const writes: Array<string> = [];
      const layer = stubClient(writes);

      const first = await Effect.runPromise(
        Effect.provide(
          downloadArtwork({
            folder,
            covers: remoteCovers,
            config: artworkConfig({ saveArtwork: false }),
          }),
          layer,
        ),
      );
      const second = await Effect.runPromise(
        Effect.provide(
          downloadArtwork({
            folder,
            covers: remoteCovers,
            config: artworkConfig({ saveArtwork: false }),
          }),
          layer,
        ),
      );

      expect(first.tempDir).not.toBeNull();
      expect(first.embedPath).not.toBeNull();
      expect(second.tempDir).not.toBe(first.tempDir);
      expect(writes).toHaveLength(2);

      await Effect.runPromise(removeArtworkTempDir(first.tempDir ?? ""));
      await Effect.runPromise(removeArtworkTempDir(second.tempDir ?? ""));
      expect(await exists(first.tempDir ?? "")).toBe(false);
    });
  });

  it("n'écrit pas cover.jpg pour une playlist", async () => {
    await withFolder(async (folder) => {
      const result = await Effect.runPromise(
        Effect.provide(
          downloadArtwork({
            folder,
            covers: remoteCovers,
            config: artworkConfig({}),
            forPlaylist: true,
          }),
          stubClient([]),
        ),
      );

      expect(result.savedPath).toBeNull();
      expect(await exists(join(folder, "cover.jpg"))).toBe(false);
      await Effect.runPromise(removeArtworkTempDir(result.tempDir ?? ""));
    });
  });

  it("écrit cover.jpg dans le dossier d'un album", async () => {
    await withFolder(async (folder) => {
      const result = await Effect.runPromise(
        Effect.provide(
          downloadArtwork({
            folder,
            covers: remoteCovers,
            config: artworkConfig({ embed: false }),
          }),
          stubClient([]),
        ),
      );

      expect(result.savedPath).toBe(join(folder, "cover.jpg"));
      const written = await stat(join(folder, "cover.jpg"));
      expect(written.size).toBe(JPEG.byteLength);
      expect(result.tempDir).toBeNull();
    });
  });

  it("logue la raison d'une pochette qui ne se télécharge pas", async () => {
    await withFolder(async (folder) => {
      const lines: Array<string> = [];
      const result = await Effect.runPromise(
        Effect.provide(
          downloadArtwork({
            folder,
            covers: remoteCovers,
            config: artworkConfig({}),
          }),
          Layer.merge(
            failingClient(
              new HttpClientError({
                url: "https://img.test/cover.jpg",
                status: 403,
                message: "Forbidden by the image host",
              }),
            ),
            Logger.layer([captureLogger(lines)]),
          ),
        ),
      );

      expect(result.embedPath).toBeNull();
      expect(result.savedPath).toBeNull();
      expect(lines.join("\n")).toContain("Forbidden by the image host");
    });
  });

  it("logue l'échec fs de la pochette au lieu de le rendre en défaut", async () => {
    await withFolder(async (folder) => {
      const blocker = join(folder, "blocker");
      await writeFile(blocker, "not a directory");
      const lines: Array<string> = [];

      const result = await Effect.runPromise(
        Effect.provide(
          downloadArtwork({
            folder: join(blocker, "art"),
            covers: remoteCovers,
            config: artworkConfig({ embed: false }),
          }),
          Layer.merge(stubClient([]), Logger.layer([captureLogger(lines)])),
        ),
      );

      expect(result.savedPath).toBeNull();
      expect(lines.join("\n")).toContain("ENOTDIR");
    });
  });
});
