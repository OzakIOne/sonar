import { describe, expect, it } from "vitest";
import { Effect, Fiber, Layer } from "effect";
import { execFile } from "node:child_process";
import { access, copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { DownloadDb, type DownloadDbShape, type DownloadKey } from "./database.ts";
import {
  HttpClient,
  HttpClientError,
  type HttpClientShape,
  type HttpRequestOptions,
} from "./http-client.ts";
import { ripMedia } from "./media.ts";
import { decodeConfigResult } from "./config.ts";
import type { Source, StreamripConfig } from "./types.ts";

const execFileAsync = promisify(execFile);

const TRACK_ID = "12345678";
const STREAM_URL = "https://cdn.test/audio.flac";
const TRACK_FILENAME = "03. Fleetwood Mac - Dreams";

const trackKey = (source: Source, id: string): DownloadKey => ({
  source,
  mediaType: "track",
  id,
});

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

const qobuzLogin = {
  user: { credential: { parameters: [{ name: "short", value: "token" }] } },
  user_auth_token: "user-auth-token",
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

interface StubInput {
  readonly audio: string;
  readonly size: number;
  readonly album?: unknown;
  readonly body?: Buffer;
  readonly downloadError?: HttpClientError;
  readonly onDownload?: (path: string) => Promise<void>;
  readonly hangAfterWrite?: boolean;
}

const makeHttpStub = (input: StubInput) => {
  const downloadPaths: Array<string> = [];
  const shape: HttpClientShape = {
    get: (url) =>
      url.includes("track/getFileUrl")
        ? Effect.succeed(new Response(null, { status: 200 }))
        : Effect.fail(notStubbed(url)),
    getText: (url) => Effect.fail(notStubbed(url)),
    post: (url) => Effect.fail(notStubbed(url)),
    postForm: (url) => Effect.fail(notStubbed(url)),
    postJsonValue: (url) =>
      url.includes("user/login") ? Effect.succeed(qobuzLogin) : Effect.fail(notStubbed(url)),
    getJsonValue: (url: string, _options?: HttpRequestOptions) => {
      if (url.includes("track/getFileUrl")) return Effect.succeed({ url: STREAM_URL });
      if (url.includes("album/get") && input.album !== undefined)
        return Effect.succeed(input.album);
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
    head: (url) => Effect.succeed(url === STREAM_URL ? input.size : 1024),
    downloadToFile: (url, path) => {
      if (url !== STREAM_URL) return Effect.fail(notStubbed(url));
      downloadPaths.push(path);
      const downloadError = input.downloadError;
      if (downloadError !== undefined) return Effect.fail(downloadError);
      const body = input.body;
      const onDownload = input.onDownload;
      const write = Effect.promise(async () => {
        if (onDownload !== undefined) await onDownload(path);
        else if (body !== undefined) await writeFile(path, body);
        else await copyFile(input.audio, path);
        return input.size;
      });
      return input.hangAfterWrite === true ? Effect.flatMap(write, () => Effect.never) : write;
    },
  };
  return { downloadPaths, layer: Layer.succeed(HttpClient, HttpClient.of(shape)) };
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

const configFor = (
  downloadsFolder: string,
  extra: Record<string, unknown> = {},
): StreamripConfig => {
  const decoded = decodeConfigResult(
    {
      qobuz: {
        appId: "123456789",
        emailOrUserId: "user@test",
        secrets: ["secret"],
        passwordOrToken: "token",
      },
      sourceSubdirectories: false,
      filepaths: { addSinglesToFolder: false },
      artwork: { embed: false, embedSize: "large" },
      ...extra,
    },
    downloadsFolder,
  );
  if (!decoded.ok) throw new Error(`invalid test config: ${decoded.message}`);
  return decoded.config;
};

const runRip = (input: {
  readonly config: StreamripConfig;
  readonly stub: Layer.Layer<HttpClient>;
  readonly dbPath: string;
  readonly mediaType: "track" | "album";
  readonly itemId: string;
}) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const db = yield* DownloadDb;
        return yield* ripMedia({
          source: "qobuz",
          mediaType: input.mediaType,
          itemId: input.itemId,
          rawUrl: `https://play.qobuz.com/${input.mediaType}/${input.itemId}`,
          config: input.config,
          db,
        });
      }),
      Layer.merge(DownloadDb.Live(input.dbPath), input.stub),
    ),
  );

const withDb = <A>(
  dbPath: string,
  run: (db: DownloadDbShape) => Effect.Effect<A, unknown>,
): Promise<A> =>
  Effect.runPromise(Effect.provide(Effect.flatMap(DownloadDb, run), DownloadDb.Live(dbPath)));

const downloadedIds = (dbPath: string) =>
  withDb(dbPath, (db) => db.listDownloaded).then((entries) => entries.map((entry) => entry.id));

const failedIds = (dbPath: string) =>
  withDb(dbPath, (db) => db.listFailed).then((entries) => entries.map((entry) => entry.id));

const fileExists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const stageLeftovers = (folder: string): Promise<ReadonlyArray<string>> =>
  readdir(folder)
    .then((names) => names.filter((name) => name.includes(".part")))
    .catch(() => []);

describe("media pipeline", () => {
  it("downloads, tags and records a single track", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size });
      const config = configFor(downloadsFolder);

      const result = await runRip({
        config,
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(result.status).toBe("done");
      expect(result.files).toEqual([join(downloadsFolder, `${TRACK_FILENAME}.flac`)]);
      const tags = await readTags(result.files[0] ?? "");
      expect(tags).toMatchObject({
        title: "Dreams",
        artist: "Fleetwood Mac",
        album: "Rumours",
        isrc: "USWB10100001",
      });

      expect(await downloadedIds(dbPath)).toEqual([TRACK_ID]);
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
    });
  });

  it("converts before tagging so the converted file keeps its metadata", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size });
      const config = configFor(downloadsFolder, { conversion: { enabled: true, codec: "mp3" } });

      const result = await runRip({
        config,
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      const converted = join(downloadsFolder, `${TRACK_FILENAME}.mp3`);
      expect(result.files).toEqual([converted]);
      const tags = await readTags(converted);
      expect(tags).toMatchObject({ title: "Dreams", artist: "Fleetwood Mac", album: "Rumours" });
      await expect(stat(join(downloadsFolder, `${TRACK_FILENAME}.flac`))).rejects.toThrow();
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
    });
  });

  it("writes the download to a .part path and renames it only after tagging", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const finalPath = join(downloadsFolder, `${TRACK_FILENAME}.flac`);
      const seen: Array<{ readonly path: string; readonly finalExisted: boolean }> = [];
      const stub = makeHttpStub({
        audio,
        size,
        onDownload: async (path) => {
          seen.push({ path, finalExisted: await fileExists(finalPath) });
          await copyFile(audio, path);
        },
      });

      const result = await runRip({
        config: configFor(downloadsFolder),
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(seen).toEqual([
        { path: join(downloadsFolder, `${TRACK_FILENAME}.part.flac`), finalExisted: false },
      ]);
      expect(result.files).toEqual([finalPath]);
      expect(await fileExists(finalPath)).toBe(true);
      expect(await fileExists(join(downloadsFolder, `${TRACK_FILENAME}.part.flac`))).toBe(false);
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
    });
  });

  it("removes the .part file when the download is interrupted", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      let signal: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        signal = resolve;
      });
      const stub = makeHttpStub({
        audio,
        size: 0,
        hangAfterWrite: true,
        onDownload: async (path) => {
          await writeFile(path, "partial audio");
          signal();
        },
      });

      const fiber = Effect.runFork(
        Effect.provide(
          Effect.gen(function* () {
            const db = yield* DownloadDb;
            yield* ripMedia({
              source: "qobuz",
              mediaType: "track",
              itemId: TRACK_ID,
              rawUrl: `https://play.qobuz.com/track/${TRACK_ID}`,
              config: configFor(downloadsFolder),
              db,
            });
          }),
          Layer.merge(DownloadDb.Live(dbPath), stub.layer),
        ),
      );
      await started;
      await Effect.runPromise(Fiber.interrupt(fiber));

      expect(await fileExists(join(downloadsFolder, `${TRACK_FILENAME}.part.flac`))).toBe(false);
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
      expect(await downloadedIds(dbPath)).toEqual([]);
    });
  });

  it("skips a track already present in the database", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size });
      await withDb(dbPath, (db) => db.markDownloaded(trackKey("qobuz", TRACK_ID)));

      const result = await runRip({
        config: configFor(downloadsFolder),
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(result).toMatchObject({ status: "skipped", files: [] });
      expect(stub.downloadPaths).toEqual([]);
    });
  });

  it("écrit les pistes d'un album dans le dossier d'album", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size, album: qobuzAlbum });
      const albumFolder = join(
        downloadsFolder,
        "Fleetwood Mac - Rumours (1977) [FLAC] [16B-44.1kHz]",
      );

      const result = await runRip({
        config: configFor(downloadsFolder),
        stub: stub.layer,
        dbPath,
        mediaType: "album",
        itemId: "alb-0001",
      });

      expect(result.files).toEqual([join(albumFolder, `${TRACK_FILENAME}.flac`)]);
      await expect(stat(join(downloadsFolder, `${TRACK_FILENAME}.flac`))).rejects.toThrow();
      expect(await downloadedIds(dbPath)).toEqual([TRACK_ID]);
      expect(await stageLeftovers(albumFolder)).toEqual([]);
    });
  });

  it("enregistre l'échec d'une piste isolée dans la table failed", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const stub = makeHttpStub({
        audio,
        size: 0,
        downloadError: new HttpClientError({
          url: STREAM_URL,
          status: 404,
          message: "Not Found",
        }),
      });

      const result = await runRip({
        config: configFor(downloadsFolder),
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(result.status).toBe("failed");
      expect(result.error).toContain("Download failed for");
      expect(result.error).toContain("Not Found");
      expect(await downloadedIds(dbPath)).toEqual([]);
      expect(await failedIds(dbPath)).toEqual([TRACK_ID]);
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
    });
  });

  it("n'enregistre pas done quand la conversion échoue", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size, body: Buffer.from("not audio") });
      const config = configFor(downloadsFolder, { conversion: { enabled: true, codec: "mp3" } });

      const result = await runRip({
        config,
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(result.status).toBe("failed");
      expect(result.error).toContain("Conversion failed for");
      expect(await downloadedIds(dbPath)).toEqual([]);
      expect(await failedIds(dbPath)).toEqual([TRACK_ID]);
      await expect(stat(join(downloadsFolder, `${TRACK_FILENAME}.mp3`))).rejects.toThrow();
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
    });
  });

  it("enregistre une ligne failed quand une écriture fs échoue", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size });
      const blocker = join(dirname(downloadsFolder), "blocker");
      await writeFile(blocker, "not a directory");

      const result = await runRip({
        config: configFor(join(blocker, "downloads")),
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(result.status).toBe("failed");
      expect(result.error).not.toBeNull();
      expect(await downloadedIds(dbPath)).toEqual([]);
      expect(await failedIds(dbPath)).toEqual([TRACK_ID]);
    });
  });

  it("n'enregistre pas done quand le corps reçu est plus court que la taille annoncée", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size: size + 4096 });

      const result = await runRip({
        config: configFor(downloadsFolder),
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(result.status).toBe("failed");
      expect(result.error).toContain(`expected ${size + 4096} bytes`);
      expect(await downloadedIds(dbPath)).toEqual([]);
      expect(await failedIds(dbPath)).toEqual([TRACK_ID]);
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
    });
  });

  it("supprime les restes .part du dossier de téléchargement au démarrage", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      await mkdir(downloadsFolder, { recursive: true });
      const stale = [
        join(downloadsFolder, "01. Stale - Leftover.part.flac"),
        join(downloadsFolder, "02. Stale - Leftover.part.mp3"),
      ];
      for (const path of stale) await writeFile(path, "partial");
      const kept = join(downloadsFolder, "cover.jpg");
      await writeFile(kept, "image");
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size });

      const result = await runRip({
        config: configFor(downloadsFolder),
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(result.status).toBe("done");
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
      expect(await fileExists(kept)).toBe(true);
    });
  });

  it("n'enregistre pas done quand le tagging échoue", async () => {
    await withWorkspace(async ({ downloadsFolder, audio, dbPath }) => {
      const { size } = await stat(audio);
      const stub = makeHttpStub({ audio, size, body: Buffer.from("not audio") });

      const result = await runRip({
        config: configFor(downloadsFolder),
        stub: stub.layer,
        dbPath,
        mediaType: "track",
        itemId: TRACK_ID,
      });

      expect(result.status).toBe("failed");
      expect(result.error).toContain("Tagging failed for");
      expect(await downloadedIds(dbPath)).toEqual([]);
      expect(await failedIds(dbPath)).toEqual([TRACK_ID]);
      await expect(stat(join(downloadsFolder, `${TRACK_FILENAME}.flac`))).rejects.toThrow();
      expect(await stageLeftovers(downloadsFolder)).toEqual([]);
    });
  });
});
