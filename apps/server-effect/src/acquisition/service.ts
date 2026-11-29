import { Effect, FileSystem } from "effect";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { httpError } from "../http/problem.ts";
import { uuidv7 } from "../ids.ts";
import { scanLibrary } from "../library/scan.ts";
import * as acquisitions from "../repositories/acquisitions.ts";
import { finishJob } from "../repositories/library.ts";
import {
  discoverWithLocalProvider,
  fetchWithLocalProvider,
  type DiscoverResult,
  type ProviderName,
} from "./providers.ts";
import {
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
  httpError(503, "provider_unavailable", "Local acquisition provider is not configured");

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
          httpError(503, "provider_unavailable", `${provider} is not configured`),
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
    const text = yield* Effect.tryPromise({
      try: () => readFile(manifestPath, "utf8"),
      catch: () => localUnavailable(),
    });
    const parsed = yield* Effect.try({
      try: () => JSON.parse(text) as unknown,
      catch: () => httpError(503, "provider_unavailable", "Local manifest is invalid"),
    });
    if (!Array.isArray(parsed)) {
      return yield* Effect.fail(
        httpError(503, "provider_unavailable", "Local manifest is invalid"),
      );
    }
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const record = item as Record<string, unknown>;
      if (record["providerId"] !== providerId) continue;
      const stringValue = (key: string): string =>
        typeof record[key] === "string" ? (record[key] as string) : "";
      return {
        providerId,
        title: stringValue("title"),
        artist: stringValue("artist"),
        album: stringValue("album"),
        durationMs: typeof record["durationMs"] === "number" ? record["durationMs"] : 0,
        file: stringValue("file"),
      };
    }
    return yield* Effect.fail(httpError(404, "provider_not_found", "Unknown provider item"));
  });

export interface RequestOutcome {
  readonly status: number;
  readonly body: unknown;
  readonly requestId: string | null;
  readonly jobId: string | null;
}

export const createAcquisitionRequest = (input: {
  readonly userId: string;
  readonly provider: ProviderName;
  readonly providerId: string;
  readonly query: string | null;
  readonly config: ServerConfigShape;
}) =>
  Effect.gen(function* () {
    if (input.provider === "lidarr") {
      const album = yield* findAlbum({
        config: input.config,
        foreignAlbumId: input.providerId,
      });
      const existing = yield* acquisitions.findAlbumByTitleAndArtist({
        title: album.title,
        artist: album.artist,
      });
      if (existing._tag === "Some") {
        const track = yield* acquisitions.findFirstTrackOfAlbum(existing.value.id);
        if (track._tag === "Some") {
          return {
            status: 200,
            body: { trackId: track.value.id, errorCode: "duplicate" },
            requestId: null,
            jobId: null,
          } satisfies RequestOutcome;
        }
      }
      const { startJob } = yield* Effect.tryPromise({
        try: () => import("../repositories/jobs.ts"),
        catch: () => httpError(500, "internal_error", "Cannot load the job repository"),
      });
      const jobId = yield* startJob("acquire");
      const requestId = yield* acquisitions.insertRequest({
        userId: input.userId,
        provider: input.provider,
        providerId: input.providerId,
        query: input.query,
        title: album.title,
        artist: album.artist,
        album: album.title,
        jobId,
      });
      return {
        status: 202,
        body: { requestId, jobId },
        requestId,
        jobId,
      } satisfies RequestOutcome;
    }
    if (input.provider !== "local") {
      return yield* Effect.fail(
        httpError(503, "provider_unavailable", `${input.provider} is not configured`),
      );
    }
    if (input.config.acquisitionManifestPath.length === 0) {
      return yield* Effect.fail(localUnavailable());
    }
    const entry = yield* localEntryById(input.providerId, input.config.acquisitionManifestPath);
    const duplicate = yield* acquisitions.findDuplicateTrack({
      title: entry.title,
      artist: entry.artist,
      durationMs: entry.durationMs,
    });
    if (duplicate._tag === "Some") {
      return {
        status: 200,
        body: { trackId: duplicate.value.id, errorCode: "duplicate" },
        requestId: null,
        jobId: null,
      } satisfies RequestOutcome;
    }
    const { startJob } = yield* Effect.tryPromise({
      try: () => import("../repositories/jobs.ts"),
      catch: () => httpError(500, "internal_error", "Cannot load the job repository"),
    });
    const jobId = yield* startJob("acquire");
    const requestId = yield* acquisitions.insertRequest({
      userId: input.userId,
      provider: input.provider,
      providerId: input.providerId,
      query: input.query,
      title: entry.title,
      artist: entry.artist,
      album: entry.album,
      jobId,
    });
    return {
      status: 202,
      body: { requestId, jobId },
      requestId,
      jobId,
    } satisfies RequestOutcome;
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
    yield* acquisitions.updateRequest(input.requestId, { status: "resolving", progress: 0.1 });
    const album = yield* findAlbum({ config: input.config, foreignAlbumId: input.providerId });
    yield* acquisitions.updateRequest(input.requestId, { status: "downloading", progress: 0.3 });
    yield* startAlbumAcquisition({
      config: input.config,
      foreignAlbumId: input.providerId,
    });
    const deadline = Date.now() + LIDARR_DEADLINE_MS;
    let state = yield* albumState({
      config: input.config,
      foreignAlbumId: input.providerId,
    });
    while (
      state.trackFileCount === 0 ||
      (state.trackCount > 0 && state.trackFileCount < state.trackCount)
    ) {
      if (yield* isCanceled(input.requestId)) {
        yield* finishJob(input.jobId, "canceled", null, "canceled");
        return;
      }
      if (Date.now() > deadline) {
        return yield* Effect.fail(
          httpError(503, "provider_unavailable", "Lidarr did not import the album in time"),
        );
      }
      yield* Effect.sleep(`${LIDARR_POLL_INTERVAL_MS} millis`);
      state = yield* albumState({
        config: input.config,
        foreignAlbumId: input.providerId,
      });
    }
    yield* acquisitions.updateRequest(input.requestId, { status: "importing", progress: 0.6 });
    yield* scanLibrary();
    const track = yield* acquisitions.findTrackByAlbumAndArtist({
      album: album.title,
      artist: album.artist,
    });
    if (track._tag === "None") {
      return yield* Effect.fail(
        httpError(500, "import_failed", "Lidarr import was not found in the library"),
      );
    }
    yield* acquisitions.updateRequest(input.requestId, {
      status: "done",
      progress: 1,
      trackId: track.value.id,
    });
    yield* finishJob(input.jobId, "succeeded", { trackId: track.value.id }, null);
  });

export const runAcquisition = (input: {
  readonly requestId: string;
  readonly jobId: string;
  readonly config: ServerConfigShape;
}) =>
  Effect.gen(function* () {
    const fail = (code: string) =>
      Effect.gen(function* () {
        yield* acquisitions.updateRequest(input.requestId, { status: "failed", errorCode: code });
        yield* finishJob(input.jobId, "failed", { code }, code);
      });

    const run = Effect.gen(function* () {
      yield* acquisitions.updateRequest(input.requestId, { status: "resolving", progress: 0.1 });
      const current = yield* acquisitions.getRequest(input.requestId);
      if (current._tag === "None") return;
      const request = current.value;
      if (request.status === "canceled") {
        yield* finishJob(input.jobId, "canceled", null, "canceled");
        return;
      }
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
        yield* finishJob(input.jobId, "canceled", null, "canceled");
        return;
      }
      yield* acquisitions.updateRequest(input.requestId, { status: "downloading", progress: 0.3 });
      const file = yield* fetchWithLocalProvider({
        providerId: entry.providerId,
        manifestPath: manifestOf(input.config),
        inboxDir: input.config.inboxDir,
      });
      if (yield* isCanceled(input.requestId)) {
        yield* finishJob(input.jobId, "canceled", null, "canceled");
        return;
      }
      yield* acquisitions.updateRequest(input.requestId, { status: "importing", progress: 0.6 });
      yield* scanLibrary();
      const track = yield* acquisitions.findTrackBySourcePath(file.path);
      if (track._tag === "None") {
        return yield* Effect.fail(
          httpError(500, "import_failed", "Acquired file was not imported"),
        );
      }
      yield* acquisitions.updateRequest(input.requestId, {
        status: "done",
        progress: 1,
        trackId: track.value.id,
      });
      yield* finishJob(input.jobId, "succeeded", { trackId: track.value.id }, null);
    });

    const result = yield* Effect.result(run);
    if (result._tag === "Failure") {
      const error = result.failure;
      const code =
        typeof error === "object" &&
        error !== null &&
        "_tag" in error &&
        error._tag === "HttpError" &&
        "code" in error
          ? String(error.code)
          : "import_failed";
      yield* fail(code);
    }
  });

export const cancelAcquisition = (input: { readonly userId: string; readonly requestId: string }) =>
  Effect.gen(function* () {
    const current = yield* acquisitions.getRequest(input.requestId);
    if (current._tag === "None") return OptionNone();
    const request = current.value;
    if (request.status === "done" || request.status === "failed" || request.status === "canceled") {
      return { changed: false, request };
    }
    yield* acquisitions.updateRequest(input.requestId, { status: "canceled" });
    if (request.jobId !== null) {
      yield* finishJob(request.jobId, "canceled", null, "canceled");
    }
    const updated = yield* acquisitions.getRequest(input.requestId);
    return { changed: true, request: updated._tag === "Some" ? updated.value : request };
  });

const OptionNone = () => null as null;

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
        httpError(503, "provider_unavailable", `${input.provider} is not configured`),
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
        httpError(500, "provider_unavailable", `Cannot fetch ${basename(entry.file)}`),
      );
    }
    const info = yield* fs.stat(target);
    const id = uuidv7();
    yield* acquisitions.insertMediaCache({
      id,
      provider: input.provider,
      providerId: input.providerId,
      path: target,
      sizeBytes: Number(info.size),
    });
    return { id, path: target, size_bytes: Number(info.size) };
  });
