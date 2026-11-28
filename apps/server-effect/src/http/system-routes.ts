import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Effect, FileSystem, Layer, Result } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { SqlClient } from "effect/sql";
import { parse } from "yaml";
import { ServerConfig } from "../auth/server-config.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const PROTOTYPES_ENABLED = process.env["SONAR_PROTOTYPES"] === "1";

const VERSION = process.env["SONAR_VERSION"] ?? "1.0.0";
const COMMIT = process.env["SONAR_COMMIT"] ?? "dev";
const BUILT_AT =
  process.env["SONAR_BUILT_AT"] ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const CONTRACT_PATH = process.env["SONAR_CONTRACT_PATH"];

const findContractPath = (): string => {
  if (CONTRACT_PATH !== undefined) return CONTRACT_PATH;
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

let contractCache: unknown = undefined;

const readContract = (): Effect.Effect<
  unknown,
  ReturnType<typeof httpError>,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    if (contractCache !== undefined) return contractCache;
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs
      .readFileString(findContractPath())
      .pipe(
        Effect.mapError(() => httpError(500, "internal_error", "Cannot read the frozen contract")),
      );
    const parsed = yield* Effect.try({
      try: () => parse(text) as unknown,
      catch: () => httpError(500, "internal_error", "Cannot parse the frozen contract"),
    });
    contractCache = parsed;
    return parsed;
  });

const ffmpegAvailable = (): Effect.Effect<boolean> =>
  Effect.promise(
    () =>
      new Promise<boolean>((resolvePromise) => {
        execFile(
          process.env["SONAR_FFMPEG"] ?? "ffmpeg",
          ["-version"],
          { timeout: 3000 },
          (error) => {
            resolvePromise(error === null);
          },
        );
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
      const sql = yield* SqlClient.SqlClient;
      const database = yield* Effect.result(sql`SELECT 1 AS ok`);
      const audio = yield* ffmpegAvailable();
      const tracks = yield* Effect.result(
        sql<{ total: number }>`SELECT COUNT(*) AS total FROM tracks`,
      );
      const config = yield* ServerConfig;
      const transcodeBytes = yield* directoryBytes(resolve(config.cacheDir, "transcode"));
      const coverBytes = yield* directoryBytes(resolve(config.cacheDir, "covers"));
      const cacheBytes = transcodeBytes + coverBytes;
      const degraded = Result.isFailure(database) || !audio;
      const body = {
        status: degraded ? "degraded" : "ok",
        version: VERSION,
        db: Result.isSuccess(database) ? "ok" : "down",
        ffmpeg: audio ? "ok" : "missing",
        cacheBytes,
        libraryTracks: Result.isSuccess(tracks) ? (tracks.success[0]?.total ?? 0) : 0,
      };
      return yield* HttpServerResponse.json(body, { status: degraded ? 503 : 200 });
    }),
  ),
);

export const versionRoute = HttpRouter.add(
  "GET",
  "/version",
  respond(
    HttpServerResponse.json({
      version: VERSION,
      commit: COMMIT,
      builtAt: BUILT_AT,
      contract: "v1",
    }),
  ),
);

export const openapiRoute = HttpRouter.add(
  "GET",
  "/openapi.json",
  respond(
    Effect.gen(function* () {
      const contract = yield* readContract();
      return yield* HttpServerResponse.json(contract);
    }),
  ),
);

const prototypeDirectory = (): string | null => {
  if (!PROTOTYPES_ENABLED) return null;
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
    const root = prototypeDirectory();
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
