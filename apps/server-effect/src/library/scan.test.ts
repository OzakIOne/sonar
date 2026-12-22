import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, FileSystem, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { scanLibrary } from "./scan.ts";

const exec = (file: string, args: ReadonlyArray<string>): Promise<unknown> =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

const makeAudio = async (
  path: string,
  tags: {
    title: string;
    artist: string;
    album: string;
    albumArtist: string;
    track: number;
    date: string;
    genre: string;
    recordingMbid?: string;
  },
): Promise<void> => {
  await exec("ffmpeg", [
    "-v",
    "quiet",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.4",
    "-metadata",
    `title=${tags.title}`,
    "-metadata",
    `artist=${tags.artist}`,
    "-metadata",
    `album=${tags.album}`,
    "-metadata",
    `album_artist=${tags.albumArtist}`,
    "-metadata",
    `track=${tags.track}`,
    "-metadata",
    `date=${tags.date}`,
    "-metadata",
    `genre=${tags.genre}`,
    ...(tags.recordingMbid === undefined
      ? []
      : ["-metadata", `MUSICBRAINZ_TRACKID=${tags.recordingMbid}`]),
    "-y",
    path,
  ]);
};

const makeVideo = async (path: string, title: string): Promise<void> => {
  await exec("ffmpeg", [
    "-v",
    "quiet",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.4",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=64x48:d=0.4",
    "-shortest",
    "-c:v",
    "mpeg4",
    "-c:a",
    "aac",
    "-metadata",
    `title=${title}`,
    "-y",
    path,
  ]);
};

const base = join(tmpdir(), `sonar-scan-${randomUUID()}`);

beforeAll(async () => {
  await rm(base, { recursive: true, force: true });
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("library scan", () => {
  test("relinks a replaced inbox file instead of serving stale audio", async () => {
    const inboxDir = join(base, "relink-inbox");
    const libraryDir = join(base, "relink-library");
    const filename = join(base, "relink.db");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(inboxDir, { recursive: true });

    const source = join(inboxDir, "replace.flac");
    await makeAudio(source, {
      title: "Version une",
      artist: "QB9",
      album: "Relink",
      albumArtist: "QB9",
      track: 1,
      date: "2024-01-01",
      genre: "Rap FR",
    });
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));

    const run = Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      yield* scanLibrary();
      const first = yield* sql<{ id: string; path: string; title: string }>`
        SELECT id, path, title FROM tracks`;
      const managedPath = first[0]?.path ?? "";

      yield* fs.remove(source);
      yield* Effect.tryPromise(() =>
        makeAudio(source, {
          title: "Version deux",
          artist: "QB9",
          album: "Relink",
          albumArtist: "QB9",
          track: 1,
          date: "2024-01-01",
          genre: "Rap FR",
        }),
      );
      yield* scanLibrary();

      const sourceInfo = yield* fs.stat(source);
      const managedInfo = yield* fs.stat(managedPath);
      const row = yield* sql<{ id: string; title: string }>`SELECT id, title FROM tracks`;
      return {
        title: row[0]?.title ?? "",
        sameInode:
          Option.getOrNull(sourceInfo.ino) === Option.getOrNull(managedInfo.ino) &&
          sourceInfo.dev === managedInfo.dev,
        sameId: row[0]?.id === first[0]?.id,
      };
    });

    const result = await Effect.runPromise(
      Effect.provide(
        run,
        Layer.mergeAll(
          databaseLayer({ filename }),
          serverConfigLayer({ inboxDir, libraryDir }),
          NodeFileSystem.layer,
        ),
      ),
    );

    expect(result.title).toBe("Version deux");
    expect(result.sameInode).toBe(true);
    expect(result.sameId).toBe(true);
  });

  test("imports, dedupes and tracks missing files", async () => {
    const inboxDir = join(base, "inbox");
    const libraryDir = join(base, "library");
    const filename = join(base, "sonar.db");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(inboxDir, { recursive: true });

    await makeAudio(join(inboxDir, "a.flac"), {
      title: "Nuit Blanche",
      artist: "QB9 & Nekfeu",
      album: "Nuit Blanche",
      albumArtist: "QB9",
      track: 1,
      date: "2023-05-21",
      genre: "Rap FR",
    });
    await makeAudio(join(inboxDir, "b.flac"), {
      title: "Salle Commune",
      artist: "QB9",
      album: "Nuit Blanche",
      albumArtist: "QB9",
      track: 2,
      date: "2023-05-21",
      genre: "Rap FR",
    });

    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));

    const program = Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;

      const first = yield* scanLibrary();
      const firstTracks = yield* sql<{ id: string; path: string; missing: number }>`
        SELECT id, path, missing FROM tracks ORDER BY path`;
      const firstArtists = yield* sql<{ name: string }>`SELECT name FROM artists ORDER BY name`;
      const featuring = yield* sql<{ total: number }>`
        SELECT COUNT(*) AS total FROM track_artists WHERE track_id = ${firstTracks[0]?.id ?? ""}`;

      const managedFirst =
        firstTracks.find((track) => track.path.includes("01 Nuit Blanche"))?.path ?? "";
      const sourceStats = yield* fs.stat(join(inboxDir, "a.flac"));
      const managedStatsEarly = yield* fs.stat(managedFirst);
      const hardlinked =
        Option.getOrNull(sourceStats.ino) === Option.getOrNull(managedStatsEarly.ino) &&
        sourceStats.dev === managedStatsEarly.dev;

      const second = yield* scanLibrary();

      const thirdFile = join(inboxDir, "c.flac");
      yield* Effect.tryPromise(() =>
        makeAudio(thirdFile, {
          title: "Late Night Drive",
          artist: "QB9",
          album: "Late Night Drive",
          albumArtist: "QB9",
          track: 1,
          date: "2025-01-10",
          genre: "Rap FR",
        }),
      );
      const third = yield* scanLibrary();

      const copySource = join(inboxDir, "a.flac");
      yield* Effect.tryPromise(async () => {
        const { copyFile } = await import("node:fs/promises");
        await copyFile(copySource, join(inboxDir, "a-copy.flac"));
      });
      const duplicateScan = yield* scanLibrary();

      yield* fs.remove(copySource);
      const missingScan = yield* scanLibrary();

      const all = yield* sql<{ path: string; missing: number }>`
        SELECT path, missing FROM tracks ORDER BY path`;
      const managedPath =
        firstTracks.find((track) => track.path.includes("01 Nuit Blanche"))?.path ?? "";
      const managedStats = yield* fs.stat(managedPath);
      const managedIno = Option.getOrNull(managedStats.ino) ?? 0n;
      const jobs = yield* sql<{ state: string }>`SELECT state FROM jobs ORDER BY created_at`;

      return {
        first,
        firstTracks,
        firstArtists,
        featuring,
        second,
        third,
        duplicateScan,
        missingScan,
        all,
        inode: managedIno,
        hardlinked,
        jobs,
      };
    });

    const result = await Effect.runPromise(
      Effect.provide(
        program,
        Layer.mergeAll(
          NodeFileSystem.layer,
          databaseLayer({ filename }),
          serverConfigLayer({ libraryDir, inboxDir, secret: "test-secret" }),
        ),
      ),
    );

    expect(result.first).toMatchObject({ scanned: 2, added: 2, duplicates: 0 });
    expect(result.firstTracks).toHaveLength(2);
    expect(result.firstArtists.map((artist) => artist.name)).toEqual(["Nekfeu", "QB9"]);
    expect(result.featuring[0]?.total).toBe(2);
    expect(result.second).toMatchObject({ scanned: 2, added: 0, unchanged: 2 });
    expect(result.third).toMatchObject({ scanned: 3, added: 1, unchanged: 2 });
    expect(result.duplicateScan).toMatchObject({ scanned: 4, duplicates: 1 });
    expect(result.missingScan).toMatchObject({ missing: 1 });
    expect(result.all.filter((track) => track.missing === 1)).toHaveLength(1);
    expect(result.jobs.every((job) => job.state === "succeeded")).toBe(true);
    expect(result.inode).toBeGreaterThan(0n);
    expect(result.hardlinked).toBe(true);
  });

  test("keeps one holder per musicbrainz recording id", async () => {
    const inboxDir = join(base, "mbid-inbox");
    const libraryDir = join(base, "mbid-library");
    const filename = join(base, "mbid.db");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(inboxDir, { recursive: true });
    const recording = "8f3471b5-7e6a-48da-86a9-c1c07a0f47ae";
    const tags = {
      artist: "Air",
      albumArtist: "Air",
      track: 1,
      date: "1998-01-16",
      genre: "Electronic",
    };
    await makeAudio(join(inboxDir, "album.flac"), {
      ...tags,
      title: "La Femme d'argent",
      album: "Moon Safari",
      recordingMbid: recording.toUpperCase(),
    });
    await makeAudio(join(inboxDir, "compilation.flac"), {
      ...tags,
      title: "La Femme d'argent",
      album: "Best Of",
      recordingMbid: recording,
    });
    await makeAudio(join(inboxDir, "garbage.flac"), {
      ...tags,
      title: "Sexy Boy",
      album: "Moon Safari",
      track: 2,
      recordingMbid: "not-an-id",
    });

    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const first = yield* scanLibrary();
          const rescan = yield* scanLibrary();
          const tracks = yield* sql<{ title: string; mbid: string | null }>`
            SELECT title, mbid FROM tracks ORDER BY mbid IS NULL, title`;
          return { first, rescan, tracks };
        }),
        Layer.mergeAll(
          NodeFileSystem.layer,
          databaseLayer({ filename }),
          serverConfigLayer({ libraryDir, inboxDir, secret: "test-secret" }),
        ),
      ),
    );

    expect(result.first).toMatchObject({ scanned: 3, added: 3 });
    expect(result.rescan).toMatchObject({ scanned: 3, unchanged: 3 });
    expect(result.tracks.map((track) => track.mbid)).toEqual([recording, null, null]);
  });

  test("scans video clips and marks removed files missing", async () => {
    const inboxDir = join(base, "video-inbox");
    const libraryDir = join(base, "video-library");
    const filename = join(base, "video.db");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(inboxDir, { recursive: true });
    const source = join(inboxDir, "Clip test.mp4");
    await makeVideo(source, "Clip test");

    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const sql = yield* SqlClient.SqlClient;
          const first = yield* scanLibrary();
          const rows = yield* sql<{
            id: string;
            title: string;
            duration_ms: number;
            width: number;
            height: number;
            format: string;
            path: string;
            missing: number;
          }>`
            SELECT id, title, duration_ms, width, height, format, path, missing
            FROM videos`;
          yield* fs.remove(source);
          const second = yield* scanLibrary();
          const after = yield* sql<{ missing: number }>`SELECT missing FROM videos`;
          return { first, rows, second, after };
        }),
        Layer.mergeAll(
          databaseLayer({ filename }),
          serverConfigLayer({ inboxDir, libraryDir }),
          NodeFileSystem.layer,
        ),
      ),
    );

    expect(result.first.videos).toMatchObject({
      scanned: 1,
      added: 1,
      updated: 0,
      unchanged: 0,
      duplicates: 0,
      missing: 0,
      restored: 0,
    });
    expect(result.rows[0]).toMatchObject({
      title: "Clip test",
      width: 64,
      height: 48,
      format: "mp4",
      missing: 0,
    });
    expect(result.rows[0]?.duration_ms).toBeGreaterThan(0);
    expect(result.rows[0]?.path).toContain("/Videos/Clip test.mp4");
    expect(result.second.videos).toMatchObject({ scanned: 0, missing: 1 });
    expect(result.after[0]?.missing).toBe(1);
  });
});
