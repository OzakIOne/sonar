import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { afterAll, describe, expect, test } from "vitest";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import * as library from "../repositories/library.ts";
import { backfillLoudness } from "./loudness-backfill.ts";
import { scanLibrary } from "./scan.ts";

const makeAudio = (path: string): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(
      "ffmpeg",
      [
        "-v",
        "quiet",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=0.4",
        "-metadata",
        "title=Backfill",
        "-metadata",
        "artist=QB9",
        "-metadata",
        "album=Mesure",
        "-metadata",
        "track=1",
        "-y",
        path,
      ],
      (error) => (error ? reject(error) : resolve()),
    );
  });

const base = join(tmpdir(), `sonar-loudness-${randomUUID()}`);

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("loudness backfill", () => {
  test("leaves loudness to a separate job and fills it afterwards", async () => {
    const inboxDir = join(base, "inbox");
    const libraryDir = join(base, "library");
    const filename = join(base, "loudness.db");
    await mkdir(inboxDir, { recursive: true });
    await makeAudio(join(inboxDir, "backfill.flac"));

    const run = Effect.gen(function* () {
      yield* runMigrations;
      const sql = yield* SqlClient.SqlClient;
      const scanned = yield* scanLibrary();
      const afterScan = yield* sql<{ loudness_lufs: number | null }>`
        SELECT loudness_lufs FROM tracks`;
      const backfill = yield* backfillLoudness();
      const afterBackfill = yield* sql<{ loudness_lufs: number | null }>`
        SELECT loudness_lufs FROM tracks`;
      const jobs = yield* sql<{ kind: string; state: string }>`
        SELECT kind, state FROM jobs WHERE kind = 'backfill'`;
      return { scanned, afterScan, backfill, afterBackfill, jobs };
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

    expect(result.scanned.loudnessPending).toBe(1);
    expect(result.afterScan[0]?.loudness_lufs).toBeNull();
    expect(result.backfill.measured).toBe(1);
    expect(result.backfill.pending).toBe(0);
    expect(result.afterBackfill[0]?.loudness_lufs).not.toBeNull();
    expect(result.jobs).toEqual([{ kind: "backfill", state: "succeeded" }]);
  });

  test("skips work when nothing is pending", async () => {
    const inboxDir = join(base, "empty-inbox");
    const libraryDir = join(base, "empty-library");
    const filename = join(base, "empty.db");
    await mkdir(inboxDir, { recursive: true });

    const summary = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          yield* runMigrations;
          return yield* backfillLoudness();
        }),
        Layer.mergeAll(
          databaseLayer({ filename }),
          serverConfigLayer({ inboxDir, libraryDir }),
          NodeFileSystem.layer,
        ),
      ),
    );

    expect(summary).toEqual({
      jobId: null,
      measured: 0,
      unavailable: 0,
      pending: 0,
      totalMillis: 0,
    });
  });

  test("a measured track is no longer a candidate", async () => {
    const inboxDir = join(base, "candidate-inbox");
    const libraryDir = join(base, "candidate-library");
    const filename = join(base, "candidate.db");
    await mkdir(inboxDir, { recursive: true });
    await makeAudio(join(inboxDir, "one.flac"));

    const counts = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          yield* runMigrations;
          yield* scanLibrary();
          const before = yield* library.countTracksWithoutLoudness;
          yield* backfillLoudness();
          const after = yield* library.countTracksWithoutLoudness;
          return { before, after };
        }),
        Layer.mergeAll(
          databaseLayer({ filename }),
          serverConfigLayer({ inboxDir, libraryDir }),
          NodeFileSystem.layer,
        ),
      ),
    );

    expect(counts).toEqual({ before: 1, after: 0 });
  });
});
