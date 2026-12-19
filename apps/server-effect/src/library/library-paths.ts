import { isAbsolute, resolve, sep } from "node:path";
import { Effect, FileSystem, Option, Schema } from "effect";
import { ServerConfig } from "../auth/server-config.ts";
import { countMissingTracksBetween } from "../repositories/library.ts";
import * as settings from "../repositories/server-settings.ts";
import { isInside } from "./paths.ts";

export class LibraryPathError extends Schema.TaggedError<
  LibraryPathError,
  { readonly brand: unique symbol }
>()("LibraryPathError", {
  code: Schema.Literals(["invalid_path", "path_not_found", "path_overlap", "path_pinned"]),
  path: Schema.String,
  detail: Schema.String,
}) {}

export interface LibraryPaths {
  readonly inboxDir: string;
  readonly libraryDir: string;
  readonly folders: ReadonlyArray<string>;
}

export interface LibraryPathsUpdate {
  readonly inboxDir?: string | undefined;
  readonly libraryDir?: string | undefined;
  readonly folders?: ReadonlyArray<string> | undefined;
}

const MAX_FOLDERS = 32;

export const effectiveLibraryPaths = Effect.fn("LibraryPaths.effective")(function* () {
  const config = yield* ServerConfig;
  const stored = yield* settings.readLibraryPaths();
  return {
    inboxDir: config.pinnedPaths.inboxDir ? config.inboxDir : (stored.inboxDir ?? config.inboxDir),
    libraryDir: config.pinnedPaths.libraryDir
      ? config.libraryDir
      : (stored.libraryDir ?? config.libraryDir),
    folders: config.pinnedPaths.folders
      ? config.libraryFolders
      : (stored.folders ?? config.libraryFolders),
  } satisfies LibraryPaths;
});

const isDirectory = Effect.fn("LibraryPaths.isDirectory")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs.stat(path).pipe(Effect.option);
  return Option.isSome(info) && info.value.type === "Directory";
});

export const folderAvailability = Effect.fn("LibraryPaths.folderAvailability")(function* (
  folders: ReadonlyArray<string>,
) {
  return yield* Effect.forEach(
    folders,
    (path) =>
      Effect.all({
        path: Effect.succeed(path),
        available: isDirectory(path),
        missingTracks: countMissingTracksBetween({
          from: `${path}${sep}`,
          before: `${path}${String.fromCharCode(sep.charCodeAt(0) + 1)}`,
        }),
      }),
    { concurrency: 8 },
  );
});

const normalizePath = (path: string): Effect.Effect<string, LibraryPathError> => {
  const trimmed = path.trim();
  if (trimmed.length === 0 || trimmed.includes("\u0000") || !isAbsolute(trimmed)) {
    return Effect.fail(
      new LibraryPathError({
        code: "invalid_path",
        path,
        detail: "Path must be absolute",
      }),
    );
  }
  return Effect.succeed(resolve(trimmed));
};

const requireDirectory = Effect.fn("LibraryPaths.requireDirectory")(function* (path: string) {
  if (yield* isDirectory(path)) return path;
  return yield* new LibraryPathError({
    code: "path_not_found",
    path,
    detail: "Folder does not exist",
  });
});

const rejectPinned = (input: { readonly field: string; readonly pinned: boolean }) =>
  input.pinned
    ? Effect.fail(
        new LibraryPathError({
          code: "path_pinned",
          path: input.field,
          detail: "This path is set by the server environment",
        }),
      )
    : Effect.void;

const findOverlap = (paths: ReadonlyArray<string>): string | undefined =>
  paths.find((path, index) =>
    paths.some(
      (other, otherIndex) =>
        otherIndex !== index && (isInside(path, other) || isInside(other, path)),
    ),
  );

export const updateLibraryPaths = Effect.fn("LibraryPaths.update")(function* (
  update: LibraryPathsUpdate,
) {
  const config = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  if (update.inboxDir !== undefined) {
    yield* rejectPinned({ field: "inboxDir", pinned: config.pinnedPaths.inboxDir });
  }
  if (update.libraryDir !== undefined) {
    yield* rejectPinned({ field: "libraryDir", pinned: config.pinnedPaths.libraryDir });
  }
  if (update.folders !== undefined) {
    yield* rejectPinned({ field: "folders", pinned: config.pinnedPaths.folders });
  }
  const current = yield* effectiveLibraryPaths();
  const inboxDir =
    update.inboxDir === undefined ? undefined : yield* normalizePath(update.inboxDir);
  const libraryDir =
    update.libraryDir === undefined ? undefined : yield* normalizePath(update.libraryDir);
  const folders =
    update.folders === undefined
      ? undefined
      : [...new Set(yield* Effect.forEach(update.folders, normalizePath))];
  if (folders !== undefined && folders.length > MAX_FOLDERS) {
    return yield* new LibraryPathError({
      code: "invalid_path",
      path: "folders",
      detail: `At most ${MAX_FOLDERS} folders`,
    });
  }
  if (folders !== undefined) yield* Effect.forEach(folders, requireDirectory, { discard: true });
  const next = {
    inboxDir: inboxDir ?? resolve(current.inboxDir),
    libraryDir: libraryDir ?? resolve(current.libraryDir),
    folders: folders ?? current.folders.map((folder) => resolve(folder)),
  };
  const overlap = findOverlap([next.inboxDir, next.libraryDir, ...next.folders]);
  if (overlap !== undefined) {
    return yield* new LibraryPathError({
      code: "path_overlap",
      path: overlap,
      detail: "Paths must not contain one another",
    });
  }
  const created = [inboxDir, libraryDir].filter((path) => path !== undefined);
  yield* Effect.forEach(
    created,
    (path) =>
      fs
        .makeDirectory(path, { recursive: true })
        .pipe(
          Effect.mapError(
            (error) =>
              new LibraryPathError({ code: "path_not_found", path, detail: error.message }),
          ),
        ),
    { discard: true },
  );
  yield* settings.writeLibraryPaths({ inboxDir, libraryDir, folders });
  return yield* effectiveLibraryPaths();
});
