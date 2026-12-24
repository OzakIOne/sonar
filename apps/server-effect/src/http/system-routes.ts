import { execFile } from "node:child_process";
import { resolve } from "node:path";
import * as TailSampling from "@slayers/tail-sampling";
import { Cache, Duration, Effect, Exit, FileSystem, Layer, Option, Result, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { parse } from "yaml";
import { ServerConfig } from "../auth/server-config.ts";
import { checkHealth } from "../repositories/library.ts";
import { renderApiDocs } from "./api-docs-page.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requestUrl } from "./request.ts";

const ancestorDirectories = (start: string): ReadonlyArray<string> =>
  Array.from({ length: 8 }, (_, depth) => resolve(start, "../".repeat(depth)));

const findUpwards = Effect.fn("System.findUpwards")(function* (relativePath: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* Effect.findFirst(
    ancestorDirectories(process.cwd()).map((directory) => resolve(directory, relativePath)),
    (candidate) => fs.exists(candidate).pipe(Effect.orElseSucceed(() => false)),
  );
});

const CONTRACT_PATH = "docs/spec/contract/openapi.yaml";

const findContractPath = (configured: string | undefined) =>
  configured === undefined
    ? Effect.map(
        findUpwards(CONTRACT_PATH),
        Option.getOrElse(() => resolve(process.cwd(), CONTRACT_PATH)),
      )
    : Effect.succeed(configured);

const readContractUncached = Effect.fn("System.readContract")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(path).pipe(
    Effect.mapError(() =>
      httpError({
        status: 500,
        code: "internal_error",
        detail: "Cannot read the frozen contract",
      }),
    ),
  );
  const unparsable = () =>
    httpError({
      status: 500,
      code: "internal_error",
      detail: "Cannot parse the frozen contract",
    });
  return yield* Effect.try({ try: () => parse(text), catch: unparsable }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Json)),
    Effect.mapError(unparsable),
  );
});

const ffmpegAvailabilityCache = new Map<
  string,
  { readonly available: boolean; readonly at: number }
>();
const FFMPEG_CACHE_TTL_MS = 5 * 60_000;

const ffmpegAvailable = (ffmpegPath: string): Effect.Effect<boolean> =>
  Effect.suspend(() => {
    const now = Date.now();
    const cached = ffmpegAvailabilityCache.get(ffmpegPath);
    if (cached !== undefined && now - cached.at < FFMPEG_CACHE_TTL_MS) {
      return Effect.succeed(cached.available);
    }
    return Effect.promise(
      () =>
        new Promise<boolean>((resolvePromise) => {
          execFile(ffmpegPath, ["-version"], { timeout: 3000 }, (error) => {
            const available = error === null;
            ffmpegAvailabilityCache.set(ffmpegPath, { available, at: Date.now() });
            resolvePromise(available);
          });
        }),
    );
  });

const directoryBytesCache = new Map<string, { readonly bytes: number; readonly at: number }>();
const DIR_BYTES_CACHE_TTL_MS = 30_000;

const directoryBytes = Effect.fn("System.directoryBytes")(function* (directory: string) {
  const cached = directoryBytesCache.get(directory);
  const now = Date.now();
  if (cached !== undefined && now - cached.at < DIR_BYTES_CACHE_TTL_MS) {
    return cached.bytes;
  }
  const fs = yield* FileSystem.FileSystem;
  const entries = yield* Effect.result(fs.readDirectoryEntries(directory));
  if (!Result.isSuccess(entries)) {
    directoryBytesCache.set(directory, { bytes: 0, at: now });
    return 0;
  }
  const files = entries.success.filter((entry) => entry.type === "File");
  const sizes = yield* Effect.forEach(
    files,
    (entry) =>
      Effect.result(fs.stat(`${directory}/${entry.name}`)).pipe(
        Effect.map((info) => (Result.isSuccess(info) ? Number(info.success.size) : 0)),
      ),
    { concurrency: 16 },
  );
  let total = 0;
  for (const size of sizes) total += size;
  directoryBytesCache.set(directory, { bytes: total, at: Date.now() });
  return total;
});

export const healthRoute = HttpRouter.add(
  "GET",
  "/health",
  respond(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const database = yield* Effect.result(checkHealth);
      const audio = yield* ffmpegAvailable(config.ffmpegPath);
      const transcodeBytes = yield* directoryBytes(resolve(config.cacheDir, "transcode"));
      const coverBytes = yield* directoryBytes(resolve(config.cacheDir, "covers"));
      const cacheBytes = transcodeBytes + coverBytes;
      const degraded = Result.isFailure(database) || !audio;
      const body = {
        status: degraded ? "degraded" : "ok",
        version: config.version,
        db: Result.isSuccess(database) ? "ok" : "down",
        ffmpeg: audio ? "ok" : "missing",
        cacheBytes,
        libraryTracks: Result.isSuccess(database) ? database.success.libraryTracks : 0,
      };
      return yield* HttpServerResponse.json(body, { status: degraded ? 503 : 200 });
    }).pipe(TailSampling.drop),
  ),
);

export const versionRoute = HttpRouter.add(
  "GET",
  "/version",
  respond(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      return yield* HttpServerResponse.json({
        version: config.version,
        commit: config.commit,
        builtAt: config.builtAt,
        contract: "v1",
      });
    }).pipe(TailSampling.drop),
  ),
);

export const contractRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const contractCache = yield* Cache.makeWith(readContractUncached, {
      capacity: 4,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
    });
    const contract = Effect.gen(function* () {
      const config = yield* ServerConfig;
      return yield* Cache.get(contractCache, yield* findContractPath(config.contractPath));
    });
    return Layer.merge(
      HttpRouter.add(
        "GET",
        "/openapi.json",
        respond(Effect.flatMap(contract, (document) => HttpServerResponse.json(document))),
      ),
      HttpRouter.add(
        "GET",
        "/api/docs",
        respond(
          Effect.map(Effect.flatMap(contract, renderApiDocs), (page) =>
            HttpServerResponse.text(page, {
              contentType: "text/html; charset=utf-8",
              headers: {
                "content-security-policy":
                  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                "x-content-type-options": "nosniff",
              },
            }),
          ),
        ),
      ),
    );
  }),
);

const prototypeRoute = HttpRouter.add(
  "GET",
  "/prototypes/*",
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    if (!config.prototypesEnabled) return HttpServerResponse.empty({ status: 404 });
    const root = yield* findUpwards("docs/prototypes");
    if (Option.isNone(root)) return HttpServerResponse.empty({ status: 404 });
    const request = yield* HttpServerRequest.HttpServerRequest;
    const name = decodeURIComponent(requestUrl(request).pathname.replace("/prototypes/", ""));
    if (name.length === 0 || name.includes("..") || name.includes("/")) {
      return HttpServerResponse.empty({ status: 404 });
    }
    const path = resolve(root.value, name);
    const fs = yield* FileSystem.FileSystem;
    const content = yield* Effect.result(fs.readFileString(path));
    if (Result.isFailure(content)) return HttpServerResponse.empty({ status: 404 });
    const contentType = name.endsWith(".css")
      ? "text/css"
      : name.endsWith(".js")
        ? "text/javascript"
        : "text/html; charset=utf-8";
    return HttpServerResponse.text(content.success, { contentType });
  }),
);

export const systemRoutes = Layer.merge(
  healthRoute,
  Layer.merge(versionRoute, Layer.merge(contractRoutes, prototypeRoute)),
);
