import { Clock, Effect, FileSystem, Option, Schedule } from "effect";
import { SqlClient } from "effect/sql";
import { basename, join } from "node:path";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { HttpError, httpError } from "../http/problem.ts";
import { uuidv7 } from "../ids.ts";
import { scanLibrary } from "../library/scan.ts";
import * as acquisitions from "../repositories/acquisitions.ts";
import { isTerminalAcquisitionStatus } from "./lifecycle.ts";
import { finishJob, startJob } from "../repositories/library.ts";
import { effectiveLibraryPaths } from "../library/library-paths.ts";
import {
  discoverWithLocalProvider,
  fetchWithLocalProvider,
  loadLocalManifest,
  type DiscoverResult,
  type ProviderName,
} from "./providers.ts";
import {
  albumImportFailure,
  albumState,
  discoverWithLidarr,
  findAlbum,
  lidarrConfigured,
  startAlbumAcquisition,
} from "./lidarr.ts";

const manifestOf = (config: ServerConfigShape): string =>
  config.acquisitionManifestPath.length > 0
    ? config.acquisitionManifestPath
    : "/nonexistent/sonar-acquisition.json";

const localUnavailable = () =>
  httpError({
    status: 503,
    code: "provider_unavailable",
    detail: "Local acquisition provider is not configured",
  });

const configuredDefaults = (config: ServerConfigShape): ReadonlyArray<ProviderName> => [
  ...(config.acquisitionManifestPath.length > 0 ? (["local"] as const) : []),
  ...(lidarrConfigured(config) ? (["lidarr"] as const) : []),
];

export const discover = (input: {
  readonly query: string;
  readonly providers: ReadonlyArray<ProviderName> | undefined;
  readonly limit: number;
  readonly config: ServerConfigShape;
}) =>
  Effect.gen(function* () {
    const wanted: ReadonlyArray<ProviderName> = input.providers ?? configuredDefaults(input.config);
    if (input.providers !== undefined) {
      for (const provider of wanted) {
        if (provider === "local") continue;
        if (provider === "lidarr" && lidarrConfigured(input.config)) continue;
        return yield* Effect.fail(
          httpError({
            status: 503,
            code: "provider_unavailable",
            detail: `${provider} is not configured`,
          }),
        );
      }
    }
    const results: DiscoverResult[] = [];
    if (wanted.includes("local")) {
      if (input.config.acquisitionManifestPath.length > 0) {
        results.push(
          ...(yield* discoverWithLocalProvider({
            query: input.query,
            limit: input.limit,
            manifestPath: input.config.acquisitionManifestPath,
          })),
        );
      } else if (wanted.length === 1) {
        return yield* Effect.fail(localUnavailable());
      }
    }
    if (wanted.includes("lidarr") && lidarrConfigured(input.config)) {
      results.push(
        ...(yield* discoverWithLidarr({
          config: input.config,
          query: input.query,
          limit: input.limit,
        })),
      );
    }
    return results.slice(0, input.limit);
  });

const localEntryById = (providerId: string, manifestPath: string) =>
  Effect.gen(function* () {
    const entries = yield* loadLocalManifest(manifestPath);
    const entry = entries.find((candidate) => candidate.providerId === providerId);
    if (entry === undefined) {
      return yield* Effect.fail(
        httpError({ status: 404, code: "provider_not_found", detail: "Unknown provider item" }),
      );
    }
    return entry;
  });

export type RequestOutcome =
  | {
      readonly kind: "duplicate";
      readonly status: 200;
      readonly body: { readonly trackId: string; readonly errorCode: "duplicate" };
    }
  | {
      readonly kind: "accepted" | "running";
      readonly status: 202;
      readonly body: { readonly requestId: string; readonly jobId: string };
    };

const requestedItem = Effect.fn("Acquisition.requestedItem")(function* (input: {
  readonly provider: ProviderName;
  readonly providerId: string;
  readonly config: ServerConfigShape;
}) {
  if (input.provider === "lidarr") {
    const album = yield* findAlbum({ config: input.config, foreignAlbumId: input.providerId });
    return { title: album.title, artist: album.artist, album: album.title, durationMs: null };
  }
  if (input.provider !== "local") {
    return yield* Effect.fail(
      httpError({
        status: 503,
        code: "provider_unavailable",
        detail: `${input.provider} is not configured`,
      }),
    );
  }
  if (input.config.acquisitionManifestPath.length === 0) {
    return yield* Effect.fail(localUnavailable());
  }
  const entry = yield* localEntryById(input.providerId, input.config.acquisitionManifestPath);
  return {
    title: entry.title,
    artist: entry.artist,
    album: entry.album,
    durationMs: entry.durationMs,
  };
});

const findOwnedTrack = Effect.fn("Acquisition.findOwnedTrack")(function* (item: {
  readonly title: string;
  readonly artist: string;
  readonly durationMs: number | null;
}) {
  if (item.durationMs !== null) {
    return yield* acquisitions.findDuplicateTrack({
      title: item.title,
      artist: item.artist,
      durationMs: item.durationMs,
    });
  }
  const album = yield* acquisitions.findAlbumByTitleAndArtist(item);
  if (Option.isNone(album)) return Option.none();
  return yield* acquisitions.findFirstTrackOfAlbum(album.value.id);
});

export const createAcquisitionRequest = Effect.fn("Acquisition.createRequest")(function* (input: {
  readonly userId: string;
  readonly provider: ProviderName;
  readonly providerId: string;
  readonly query: string | null;
  readonly config: ServerConfigShape;
}) {
  const item = yield* requestedItem(input);
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const owned = yield* findOwnedTrack(item);
      if (Option.isSome(owned)) {
        return {
          kind: "duplicate",
          status: 200,
          body: { trackId: owned.value.id, errorCode: "duplicate" },
        } satisfies RequestOutcome;
      }
      const active = yield* acquisitions.findActiveRequest(input);
      if (Option.isSome(active)) {
        return { kind: "running", status: 202, body: active.value } satisfies RequestOutcome;
      }
      const jobId = yield* startJob("acquire");
      const requestId = yield* acquisitions.insertRequest({
        userId: input.userId,
        provider: input.provider,
        providerId: input.providerId,
        query: input.query,
        title: item.title,
        artist: item.artist,
        album: item.album,
        jobId,
      });
      return { kind: "accepted", status: 202, body: { requestId, jobId } } satisfies RequestOutcome;
    }),
  );
});

const isCanceled = (requestId: string) =>
  Effect.gen(function* () {
    const current = yield* acquisitions.getRequest(requestId);
    return current._tag === "Some" && current.value.status === "canceled";
  });

const LIDARR_POLL_INTERVAL_MS = 5_000;
const LIDARR_DEADLINE_MS = 30 * 60 * 1000;

const runLidarrRequest = (input: {
  readonly requestId: string;
  readonly jobId: string;
  readonly config: ServerConfigShape;
  readonly providerId: string;
}) =>
  Effect.gen(function* () {
    const album = yield* findAlbum({ config: input.config, foreignAlbumId: input.providerId });
    yield* acquisitions.transitionRequest(input.requestId, {
      status: "downloading",
      progress: 0.3,
    });
    yield* startAlbumAcquisition({
      config: input.config,
      foreignAlbumId: input.providerId,
    });
    const startedAt = yield* Clock.currentTimeMillis;
    const deadline = startedAt + LIDARR_DEADLINE_MS;
    const pollStep = Effect.gen(function* () {
      const state = yield* albumState({
        config: input.config,
        foreignAlbumId: input.providerId,
      });
      const ready =
        state.trackFileCount > 0 &&
        (state.trackCount === 0 || state.trackFileCount >= state.trackCount);
      if (ready) return { status: "ready" } as const;
      if (yield* isCanceled(input.requestId)) return { status: "canceled" } as const;
      if (state.albumId !== null) {
        const failure = yield* albumImportFailure({ config: input.config, albumId: state.albumId });
        if (failure !== null) return { status: "failed", detail: failure } as const;
      }
      const now = yield* Clock.currentTimeMillis;
      if (now > deadline) return { status: "timeout" } as const;
      return { status: "pending" } as const;
    });
    const outcome = yield* pollStep.pipe(
      Effect.repeat({
        schedule: Schedule.spaced(`${LIDARR_POLL_INTERVAL_MS} millis`),
        until: (step) => step.status !== "pending",
      }),
    );
    if (outcome.status === "canceled") {
      yield* finishJob({ id: input.jobId, state: "canceled", result: null, errorCode: "canceled" });
      return;
    }
    if (outcome.status === "failed") {
      return yield* Effect.fail(
        httpError({ status: 502, code: "import_failed", detail: outcome.detail }),
      );
    }
    if (outcome.status === "timeout") {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: "Lidarr did not import the album in time",
        }),
      );
    }
    yield* acquisitions.transitionRequest(input.requestId, { status: "importing", progress: 0.6 });
    yield* scanLibrary();
    const track = yield* acquisitions.findTrackByAlbumAndArtist({
      album: album.title,
      artist: album.artist,
    });
    if (track._tag === "None") {
      return yield* Effect.fail(
        httpError({
          status: 500,
          code: "import_failed",
          detail: "Lidarr import was not found in the library",
        }),
      );
    }
    yield* acquisitions.transitionRequest(input.requestId, {
      status: "done",
      progress: 1,
      trackId: track.value.id,
    });
    yield* finishJob({
      id: input.jobId,
      state: "succeeded",
      result: { trackId: track.value.id },
      errorCode: null,
    });
  });

export const runAcquisition = (input: {
  readonly requestId: string;
  readonly jobId: string;
  readonly config: ServerConfigShape;
}) =>
  Effect.gen(function* () {
    const fail = (failure: { readonly code: string; readonly detail?: string }) =>
      Effect.gen(function* () {
        const current = yield* acquisitions.getRequest(input.requestId);
        if (current._tag === "Some" && isTerminalAcquisitionStatus(current.value.status)) {
          return;
        }
        yield* acquisitions
          .transitionRequest(input.requestId, { status: "failed", errorCode: failure.code })
          .pipe(Effect.catchTag("InvalidAcquisitionTransitionError", () => Effect.succeed(false)));
        yield* finishJob({
          id: input.jobId,
          state: "failed",
          result: { code: failure.code },
          errorCode: failure.code,
          ...(failure.detail === undefined ? {} : { message: failure.detail }),
        });
      });

    const run = Effect.gen(function* () {
      const current = yield* acquisitions.getRequest(input.requestId);
      if (current._tag === "None") return;
      const request = current.value;
      if (request.status === "canceled") {
        yield* finishJob({
          id: input.jobId,
          state: "canceled",
          result: null,
          errorCode: "canceled",
        });
        return;
      }
      if (isTerminalAcquisitionStatus(request.status)) return;
      yield* acquisitions.transitionRequest(input.requestId, {
        status: "resolving",
        progress: 0.1,
      });
      if (request.provider === "lidarr") {
        yield* runLidarrRequest({
          requestId: input.requestId,
          jobId: input.jobId,
          config: input.config,
          providerId: request.providerId,
        });
        return;
      }
      const entry = yield* localEntryById(request.providerId, manifestOf(input.config));
      if (yield* isCanceled(input.requestId)) {
        yield* finishJob({
          id: input.jobId,
          state: "canceled",
          result: null,
          errorCode: "canceled",
        });
        return;
      }
      yield* acquisitions.transitionRequest(input.requestId, {
        status: "downloading",
        progress: 0.3,
      });
      const file = yield* fetchWithLocalProvider({
        providerId: entry.providerId,
        manifestPath: manifestOf(input.config),
        inboxDir: (yield* effectiveLibraryPaths()).inboxDir,
      });
      if (yield* isCanceled(input.requestId)) {
        yield* finishJob({
          id: input.jobId,
          state: "canceled",
          result: null,
          errorCode: "canceled",
        });
        return;
      }
      yield* acquisitions.transitionRequest(input.requestId, {
        status: "importing",
        progress: 0.6,
      });
      yield* scanLibrary();
      const track = yield* acquisitions.findTrackBySourcePath(file.path);
      if (track._tag === "None") {
        return yield* Effect.fail(
          httpError({
            status: 500,
            code: "import_failed",
            detail: "Acquired file was not imported",
          }),
        );
      }
      yield* acquisitions.transitionRequest(input.requestId, {
        status: "done",
        progress: 1,
        trackId: track.value.id,
      });
      yield* finishJob({
        id: input.jobId,
        state: "succeeded",
        result: { trackId: track.value.id },
        errorCode: null,
      });
    });

    const result = yield* Effect.result(run);
    if (result._tag === "Failure") {
      const error = result.failure;
      yield* fail(
        error instanceof HttpError
          ? { code: error.code, detail: error.detail }
          : { code: "import_failed" },
      );
    }
  });

export const cancelAcquisition = (input: { readonly userId: string; readonly requestId: string }) =>
  Effect.gen(function* () {
    const current = yield* acquisitions.getRequest(input.requestId);
    if (current._tag === "None") return null;
    const request = current.value;
    if (isTerminalAcquisitionStatus(request.status)) {
      return { changed: false, request };
    }
    yield* acquisitions.transitionRequest(input.requestId, { status: "canceled" });
    if (request.jobId !== null) {
      yield* finishJob({
        id: request.jobId,
        state: "canceled",
        result: null,
        errorCode: "canceled",
      });
    }
    const updated = yield* acquisitions.getRequest(input.requestId);
    return { changed: true, request: updated._tag === "Some" ? updated.value : request };
  });

export const cacheEntries = () =>
  Effect.gen(function* () {
    const entries = yield* acquisitions.listMediaCache;
    return entries;
  });

export const cacheStats = (config: ServerConfigShape) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = join(config.cacheDir, "media");
    const exists = yield* fs.exists(directory);
    let bytes = 0;
    let files = 0;
    if (exists) {
      const entries = yield* fs.readDirectory(directory);
      for (const name of entries) {
        const info = yield* Effect.result(fs.stat(join(directory, name)));
        if (info._tag === "Success") {
          files += 1;
          bytes += Number(info.success.size);
        }
      }
    }
    return { directory, files, bytes };
  });

export const clearCache = (config: ServerConfigShape) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = join(config.cacheDir, "media");
    const exists = yield* fs.exists(directory);
    if (exists) {
      yield* Effect.result(fs.remove(directory, { recursive: true }));
    }
    yield* acquisitions.clearMediaCache;
    return { cleared: true };
  });

export const ensureRemoteCache = (input: {
  readonly provider: ProviderName;
  readonly providerId: string;
  readonly config: ServerConfigShape;
}) =>
  Effect.gen(function* () {
    const existing = yield* acquisitions.findMediaCache(input.provider, input.providerId);
    if (existing._tag === "Some") {
      return existing.value;
    }
    if (input.provider !== "local") {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: `${input.provider} is not configured`,
        }),
      );
    }
    const fs = yield* FileSystem.FileSystem;
    const directory = join(input.config.cacheDir, "media");
    yield* fs.makeDirectory(directory, { recursive: true });
    const entry = yield* localEntryById(input.providerId, manifestOf(input.config));
    const extension = entry.file.slice(entry.file.lastIndexOf("."));
    const target = join(directory, `${uuidv7()}${extension}`);
    const copied = yield* Effect.result(fs.copyFile(entry.file, target));
    if (copied._tag === "Failure") {
      return yield* Effect.fail(
        httpError({
          status: 500,
          code: "provider_unavailable",
          detail: `Cannot fetch ${basename(entry.file)}`,
        }),
      );
    }
    const info = yield* fs.stat(target);
    const cached = yield* acquisitions.claimMediaCache({
      id: uuidv7(),
      provider: input.provider,
      providerId: input.providerId,
      path: target,
      sizeBytes: Number(info.size),
    });
    if (cached.path !== target) yield* Effect.ignore(fs.remove(target));
    return cached;
  });
