import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Effect, FileSystem, Layer, Result } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { parse } from "yaml";
import { ServerConfig } from "../auth/server-config.ts";
import { checkHealth } from "../repositories/library.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const findContractPath = (configured: string | undefined): string => {
  if (configured !== undefined) return configured;
  let directory = process.cwd();
  for (let depth = 0; depth < 8; depth += 1) {
    const candidate = resolve(directory, "docs/spec/contract/openapi.yaml");
    if (existsSync(candidate)) return candidate;
    const parent = resolve(directory, "..");
    if (parent === directory) break;
    directory = parent;
  }
  return resolve(process.cwd(), "docs/spec/contract/openapi.yaml");
};

const contractCache = new Map<string, unknown>();

const readContract = (
  configuredPath: string | undefined,
): Effect.Effect<unknown, ReturnType<typeof httpError>, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const path = findContractPath(configuredPath);
    const cached = contractCache.get(path);
    if (cached !== undefined) return cached;
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs
      .readFileString(path)
      .pipe(
        Effect.mapError(() => httpError(500, "internal_error", "Cannot read the frozen contract")),
      );
    const parsed = yield* Effect.try({
      try: () => parse(text) as unknown,
      catch: () => httpError(500, "internal_error", "Cannot parse the frozen contract"),
    });
    contractCache.set(path, parsed);
    return parsed;
  });

const ffmpegAvailable = (ffmpegPath: string): Effect.Effect<boolean> =>
  Effect.promise(
    () =>
      new Promise<boolean>((resolvePromise) => {
        execFile(ffmpegPath, ["-version"], { timeout: 3000 }, (error) => {
          resolvePromise(error === null);
        });
      }),
  );

const directoryBytes = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* Effect.result(fs.exists(directory));
    if (!Result.isSuccess(exists) || !exists.success) return 0;
    const entries = yield* Effect.result(fs.readDirectoryEntries(directory));
    if (!Result.isSuccess(entries)) return 0;
    let total = 0;
    for (const entry of entries.success) {
      if (entry.type === "File") {
        const info = yield* Effect.result(fs.stat(`${directory}/${entry.name}`));
        if (Result.isSuccess(info)) total += Number(info.success.size);
      }
    }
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
    }),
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
    }),
  ),
);

export const openapiRoute = HttpRouter.add(
  "GET",
  "/openapi.json",
  respond(
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const contract = yield* readContract(config.contractPath);
      return yield* HttpServerResponse.json(contract);
    }),
  ),
);

const prototypeDirectory = (enabled: boolean): string | null => {
  if (!enabled) return null;
  let directory = process.cwd();
  for (let depth = 0; depth < 8; depth += 1) {
    const candidate = resolve(directory, "docs/prototypes");
    if (existsSync(candidate)) return candidate;
    const parent = resolve(directory, "..");
    if (parent === directory) break;
    directory = parent;
  }
  return null;
};

const prototypeRoute = HttpRouter.add(
  "GET",
  "/prototypes/*",
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const root = prototypeDirectory(config.prototypesEnabled);
    if (root === null) return HttpServerResponse.empty({ status: 404 });
    const request = yield* HttpServerRequest.HttpServerRequest;
    const name = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname.replace("/prototypes/", ""),
    );
    if (name.length === 0 || name.includes("..") || name.includes("/")) {
      return HttpServerResponse.empty({ status: 404 });
    }
    const path = resolve(root, name);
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
  Layer.merge(versionRoute, Layer.merge(openapiRoute, prototypeRoute)),
);
