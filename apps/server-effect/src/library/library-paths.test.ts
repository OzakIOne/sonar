import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { afterAll, describe, expect, test } from "vitest";
import { type PinnedPaths, serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import {
  effectiveLibraryPaths,
  folderAvailability,
  LibraryPathError,
  updateLibraryPaths,
} from "./library-paths.ts";
import { isInside } from "./paths.ts";
import { libraryStats } from "./read.ts";
import { scanLibrary } from "./scan.ts";

const base = join(tmpdir(), `sonar-library-paths-${randomUUID()}`);

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

const makeAudio = (input: { readonly path: string; readonly title: string }): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(
      "ffmpeg",
      [
        "-v",
        "quiet",
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=${200 + input.title.length * 40}:duration=0.4`,
        "-metadata",
        `title=${input.title}`,
        "-metadata",
        "artist=Disques",
        "-metadata",
        "album=Deux disques",
        "-y",
        input.path,
      ],
      (error) => (error ? reject(error) : resolve()),
    );
  });

const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (error instanceof LibraryPathError ? error.code : error._tag)),
  );

const unpinned: PinnedPaths = { inboxDir: false, libraryDir: false, folders: false };

const prepare = async (name: string) => {
  const root = join(base, name);
  const paths = {
    root,
    inboxDir: join(root, "inbox"),
    libraryDir: join(root, "library"),
    diskF: join(root, "disk-f", "Musique"),
    diskG: join(root, "disk-g", "Musique"),
    filename: join(root, "sonar.db"),
  };
  await Promise.all([
    mkdir(paths.diskF, { recursive: true }),
    mkdir(paths.diskG, { recursive: true }),
  ]);
  await Effect.runPromise(
    Effect.provide(runMigrations, databaseLayer({ filename: paths.filename })),
  );
  return paths;
};

const layerFor = (input: {
  readonly filename: string;
  readonly inboxDir: string;
  readonly libraryDir: string;
  readonly libraryFolders?: ReadonlyArray<string>;
  readonly pinnedPaths?: PinnedPaths;
}) =>
  Layer.mergeAll(
    databaseLayer({ filename: input.filename }),
    serverConfigLayer({
      inboxDir: input.inboxDir,
      libraryDir: input.libraryDir,
      libraryFolders: input.libraryFolders ?? [],
      pinnedPaths: input.pinnedPaths ?? unpinned,
    }),
    NodeFileSystem.layer,
  );

describe("library folders", () => {
  test("indexes folders in place and marks an unplugged disk missing until it returns", async () => {
    const paths = await prepare("in-place");
    const fileF = join(paths.diskF, "Album F", "01 Effe.flac");
    const fileG = join(paths.diskG, "01 Gee.flac");
    await mkdir(join(paths.diskF, "Album F"), { recursive: true });
    await makeAudio({ path: fileF, title: "Effe" });
    await makeAudio({ path: fileG, title: "Gee" });

    const tracks = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* sql<{ title: string; path: string; source_path: string; missing: number }>`
        SELECT title, path, source_path, missing FROM tracks ORDER BY title`;
    });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* updateLibraryPaths({ folders: [paths.diskF, paths.diskG] });
        yield* scanLibrary();
        const indexed = yield* tracks;
        const managed = yield* Effect.promise(() => readdir(paths.libraryDir, { recursive: true }));
        yield* Effect.promise(() => rename(join(paths.root, "disk-g"), join(paths.root, "away")));
        const availability = yield* folderAvailability([paths.diskF, paths.diskG]);
        const unplugged = yield* scanLibrary();
        const afterUnplug = yield* tracks;
        const reported = yield* folderAvailability([paths.diskF, paths.diskG]);
        const hidden = (yield* libraryStats("nobody")).missingTracks;
        yield* Effect.promise(() => rename(join(paths.root, "away"), join(paths.root, "disk-g")));
        const replugged = yield* scanLibrary();
        return {
          indexed,
          managed,
          availability,
          reported,
          hidden,
          unplugged: unplugged.missing,
          afterUnplug: afterUnplug.map((track) => [track.title, track.missing]),
          restored: replugged.restored,
          final: (yield* tracks).map((track) => [track.title, track.missing]),
        };
      }).pipe(Effect.provide(layerFor(paths))),
    );

    expect(result.indexed).toEqual([
      { title: "Effe", path: fileF, source_path: fileF, missing: 0 },
      { title: "Gee", path: fileG, source_path: fileG, missing: 0 },
    ]);
    expect(result.managed).toEqual([]);
    expect(result.availability).toEqual([
      { path: paths.diskF, available: true, missingTracks: 0 },
      { path: paths.diskG, available: false, missingTracks: 0 },
    ]);
    expect(result.reported).toEqual([
      { path: paths.diskF, available: true, missingTracks: 0 },
      { path: paths.diskG, available: false, missingTracks: 1 },
    ]);
    expect(result.hidden).toBe(1);
    expect(result.unplugged).toBe(1);
    expect(result.afterUnplug).toEqual([
      ["Effe", 0],
      ["Gee", 1],
    ]);
    expect(result.restored).toBe(1);
    expect(result.final).toEqual([
      ["Effe", 0],
      ["Gee", 0],
    ]);
  }, 30_000);

  test("prefers stored paths over defaults and refuses pinned, relative, missing or nested paths", async () => {
    const paths = await prepare("settings");
    const movedInbox = join(paths.root, "downloads");
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const initial = yield* effectiveLibraryPaths();
        const updated = yield* updateLibraryPaths({
          inboxDir: movedInbox,
          folders: [paths.diskF, paths.diskF],
        });
        const relative = yield* refusal(updateLibraryPaths({ folders: ["Musique"] }));
        const absent = yield* refusal(
          updateLibraryPaths({ folders: [join(paths.root, "nowhere")] }),
        );
        const nested = yield* refusal(
          updateLibraryPaths({ folders: [paths.diskF, join(paths.root, "disk-f")] }),
        );
        const insideInbox = yield* refusal(
          updateLibraryPaths({ libraryDir: join(movedInbox, "library") }),
        );
        return {
          initial,
          updated,
          errors: [relative, absent, nested, insideInbox],
        };
      }).pipe(Effect.provide(layerFor(paths))),
    );
    expect(result.initial).toEqual({
      inboxDir: paths.inboxDir,
      libraryDir: paths.libraryDir,
      folders: [],
    });
    expect(result.updated).toEqual({
      inboxDir: movedInbox,
      libraryDir: paths.libraryDir,
      folders: [paths.diskF],
    });
    expect(result.errors).toEqual([
      "invalid_path",
      "path_not_found",
      "path_overlap",
      "path_overlap",
    ]);

    const pinned = await Effect.runPromise(
      Effect.gen(function* () {
        const refused = yield* refusal(updateLibraryPaths({ folders: [] }));
        return { refused, effective: yield* effectiveLibraryPaths() };
      }).pipe(
        Effect.provide(
          layerFor({
            ...paths,
            libraryFolders: [paths.diskG],
            pinnedPaths: { inboxDir: false, libraryDir: false, folders: true },
          }),
        ),
      ),
    );
    expect(pinned.refused).toBe("path_pinned");
    expect(pinned.effective.inboxDir).toBe(movedInbox);
    expect(pinned.effective.folders).toEqual([paths.diskG]);
  });

  test("compares paths by segment, not by prefix", () => {
    expect(isInside(join(base, "music"), join(base, "music", "a.flac"))).toBe(true);
    expect(isInside(join(base, "music"), join(base, "music"))).toBe(true);
    expect(isInside(join(base, "music"), join(base, "music-g", "a.flac"))).toBe(false);
    expect(isInside(join(base, "music"), join(base, "..music", "a.flac"))).toBe(false);
    expect(isInside(join(base, "music", "a"), join(base, "music"))).toBe(false);
  });
});
