import { describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { DownloadDb } from "./database.ts";
import {
  HttpClient,
  HttpClientError,
  type HttpClientShape,
  type HttpRequestOptions,
} from "./http-client.ts";
import { ripMedia } from "./media.ts";
import { decodeConfig } from "./config.ts";

const execFileAsync = promisify(execFile);

const TRACK_ID = "12345678";
const STREAM_URL = "https://cdn.test/audio.flac";

const qobuzTrack = {
  id: TRACK_ID,
  title: "Dreams",
  streamable: true,
  track_number: 3,
  media_number: 1,
  maximum_bit_depth: 16,
  maximum_sampling_rate: 44.1,
  isrc: "USWB10100001",
  performer: { name: "Fleetwood Mac" },
  composer: { name: "Stevie Nicks" },
  album: {
    id: "alb-0001",
    title: "Rumours",
    tracks_count: 11,
    release_date_original: "1977-02-04",
    artists: [{ name: "Fleetwood Mac" }],
    genre: { name: "Rock" },
    label: { name: "Warner Records" },
    copyright: "1977 Warner Records",
    maximum_bit_depth: 16,
    maximum_sampling_rate: 44.1,
  },
};

const notStubbed = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 404, message: "not stubbed" });

const qobuzAlbum = {
  id: "alb-0001",
  title: "Rumours",
  tracks_count: 1,
  release_date_original: "1977-02-04",
  artists: [{ name: "Fleetwood Mac" }],
  genre: { name: "Rock" },
  label: { name: "Warner Records" },
  copyright: "1977 Warner Records",
  maximum_bit_depth: 16,
  maximum_sampling_rate: 44.1,
  tracks: { items: [{ id: TRACK_ID }] },
};

const makeHttpStub = (source: string, payload: { readonly size: number }, album?: unknown) => {
  const urls: Array<string> = [];
  const shape: HttpClientShape = {
    get: (url) =>
      url.includes("track/getFileUrl")
        ? Effect.succeed(new Response(null, { status: 200 }))
        : Effect.fail(notStubbed(url)),
    getText: (url) => Effect.fail(notStubbed(url)),
    post: (url) => Effect.fail(notStubbed(url)),
    postForm: (url) => Effect.fail(notStubbed(url)),
    postJsonValue: (url) => Effect.fail(notStubbed(url)),
    getJsonValue: (url: string, _options?: HttpRequestOptions) => {
      urls.push(url);
      if (url.includes("track/getFileUrl")) return Effect.succeed({ url: STREAM_URL });
      if (url.includes("album/get") && album !== undefined) return Effect.succeed(album);
      if (url.includes("track/get")) return Effect.succeed(qobuzTrack);
      return Effect.fail(notStubbed(url));
    },
    getJson: (url, schema, options) =>
      Effect.flatMap(shape.getJsonValue(url, options), (value) =>
        schema
          .decode(value)
          .pipe(
            Effect.mapError(
              (error) => new HttpClientError({ url, status: 0, message: String(error) }),
            ),
          ),
      ),
    head: (url) => Effect.succeed(url === STREAM_URL ? payload.size : 1024),
    downloadToFile: (url, path) =>
      url === STREAM_URL
        ? Effect.promise(async () => {
            await copyFile(source, path);
            return payload.size;
          })
        : Effect.fail(notStubbed(url)),
  };
  return { urls, layer: Layer.succeed(HttpClient, HttpClient.of(shape)) };
};

const readTags = async (path: string): Promise<Record<string, string>> => {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format_tags",
    "-of",
    "json",
    path,
  ]);
  const parsed: { format?: { tags?: Record<string, string> } } = JSON.parse(stdout);
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed.format?.tags ?? {})) {
    tags[key.toLowerCase()] = value;
  }
  return tags;
};

const withWorkspace = async <A>(
  run: (workspace: {
    readonly downloadsFolder: string;
    readonly audio: string;
    readonly dbPath: string;
  }) => Promise<A>,
) => {
  const root = await mkdtemp(join(tmpdir(), "streamrip-media-"));
  try {
    const audio = join(root, "source.flac");
    await execFileAsync("ffmpeg", [
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.2",
      "-c:a",
      "flac",
      "-y",
      audio,
    ]);
    const downloadsFolder = join(root, "downloads");
    return await run({ downloadsFolder, audio, dbPath: join(root, "downloads.db") });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const runRip = (
  config: ReturnType<typeof decodeConfig>,
  stub: Layer.Layer<HttpClient>,
  dbPath: string,
) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        return yield* ripMedia({
          source: "qobuz",
          mediaType: "track",
          itemId: TRACK_ID,
          rawUrl: `https://play.qobuz.com/track/${TRACK_ID}`,
          config,
          db,
        });
      }),
      Layer.merge(DownloadDb.Live(dbPath), stub),
    ),
  );

const runRipAlbum = (
  config: ReturnType<typeof decodeConfig>,
  stub: Layer.Layer<HttpClient>,
  dbPath: string,
) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        return yield* ripMedia({
          source: "qobuz",
          mediaType: "album",
          itemId: "alb-0001",
          rawUrl: "https://play.qobuz.com/album/alb-0001",
          config,
          db,
        });
      }),
      Layer.merge(DownloadDb.Live(dbPath), stub),
    ),
  );

describe("media pipeline", () => {
  it("downloads, tags and records a single track", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub(audio, { size });
      const config = decodeConfig(
        {
          qobuz: { appId: "123456789", secrets: ["secret"], passwordOrToken: "token" },
          sourceSubdirectories: false,
          filepaths: { addSinglesToFolder: false },
          artwork: { embed: false, embedSize: "large" },
        },
        downloadsFolder,
      );

      const result = await runRip(config, stub.layer, dbPath);

      expect(result.status).toBe("done");
      expect(result.files).toEqual([join(downloadsFolder, "03. Fleetwood Mac - Dreams.flac")]);
      const tags = await readTags(result.files[0] ?? "");
      expect(tags).toMatchObject({
        title: "Dreams",
        artist: "Fleetwood Mac",
        album: "Rumours",
        isrc: "USWB10100001",
      });

      const downloaded = await Effect.runPromise(
        Effect.provide(
          Effect.flatMap(DownloadDb, (db) => db.isDownloaded(TRACK_ID)),
          DownloadDb.Live(dbPath),
        ),
      );
      expect(downloaded).toBe(true);
    });
  });

  it("converts before tagging so the converted file keeps its metadata", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub(audio, { size });
      const config = decodeConfig(
        {
          qobuz: { appId: "123456789", secrets: ["secret"], passwordOrToken: "token" },
          sourceSubdirectories: false,
          filepaths: { addSinglesToFolder: false },
          artwork: { embed: false, embedSize: "large" },
          conversion: { enabled: true, codec: "mp3" },
        },
        downloadsFolder,
      );

      const result = await runRip(config, stub.layer, dbPath);

      const converted = join(downloadsFolder, "03. Fleetwood Mac - Dreams.mp3");
      expect(result.files).toEqual([converted]);
      const tags = await readTags(converted);
      expect(tags).toMatchObject({ title: "Dreams", artist: "Fleetwood Mac", album: "Rumours" });
      await expect(
        stat(join(downloadsFolder, "03. Fleetwood Mac - Dreams.flac")),
      ).rejects.toThrow();
    });
  });

  it("skips a track already present in the database", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub(audio, { size });
      const config = decodeConfig(
        {
          qobuz: { appId: "123456789", secrets: ["secret"], passwordOrToken: "token" },
          sourceSubdirectories: false,
          filepaths: { addSinglesToFolder: false },
          artwork: { embed: false, embedSize: "large" },
        },
        downloadsFolder,
      );
      await Effect.runPromise(
        Effect.provide(
          Effect.flatMap(DownloadDb, (db) => db.markDownloaded(TRACK_ID)),
          DownloadDb.Live(dbPath),
        ),
      );

      const result = await runRip(config, stub.layer, dbPath);

      expect(result).toMatchObject({ status: "skipped", files: [] });
    });
  });

  it("écrit les pistes d'un album dans le dossier d'album", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub(audio, { size }, qobuzAlbum);
      const config = decodeConfig(
        {
          qobuz: { appId: "123456789", secrets: ["secret"], passwordOrToken: "token" },
          sourceSubdirectories: false,
          filepaths: { addSinglesToFolder: false },
          artwork: { embed: false, embedSize: "large" },
        },
        downloadsFolder,
      );

      const result = await runRipAlbum(config, stub.layer, dbPath);

      const albumFolder = join(
        downloadsFolder,
        "Fleetwood Mac - Rumours (1977) [FLAC] [16B-44.1kHz]",
      );
      expect(result.files).toEqual([join(albumFolder, "03. Fleetwood Mac - Dreams.flac")]);
      await expect(
        stat(join(downloadsFolder, "03. Fleetwood Mac - Dreams.flac")),
      ).rejects.toThrow();
    });
  });

  it("enregistre l'échec d'une piste isolée dans la table failed", async () => {
    await withWorkspace(async ({ downloadsFolder, dbPath }) => {
      const shape: HttpClientShape = {
        get: (url) => Effect.fail(notStubbed(url)),
        getText: (url) => Effect.fail(notStubbed(url)),
        post: (url) => Effect.fail(notStubbed(url)),
        postForm: (url) => Effect.fail(notStubbed(url)),
        postJsonValue: (url) => Effect.fail(notStubbed(url)),
        getJsonValue: (url) => Effect.fail(notStubbed(url)),
        getJson: (url: string) => Effect.fail(notStubbed(url)),
        head: () => Effect.succeed(0),
        downloadToFile: (url) => Effect.fail(notStubbed(url)),
      };
      const config = decodeConfig(
        {
          qobuz: { appId: "123456789", secrets: ["secret"], passwordOrToken: "token" },
          sourceSubdirectories: false,
          filepaths: { addSinglesToFolder: false },
          artwork: { embed: false, embedSize: "large" },
        },
        downloadsFolder,
      );

      const result = await runRip(config, Layer.succeed(HttpClient, HttpClient.of(shape)), dbPath);

      expect(result.status).toBe("failed");
      const failed = await Effect.runPromise(
        Effect.provide(
          Effect.flatMap(DownloadDb, (db) => db.listFailed),
          DownloadDb.Live(dbPath),
        ),
      );
      expect(failed.map((entry) => entry.id)).toEqual([TRACK_ID]);
    });
  });
});
