import { Effect, FileSystem } from "effect";
import type { HttpServerRequest } from "effect/http";

const relativeBase = "http://sonar.invalid";

export const requestUrl = (request: HttpServerRequest.HttpServerRequest): URL =>
  new URL(request.url, relativeBase);

export const pathSegments = (url: URL): ReadonlyArray<string> =>
  url.pathname.split("/").filter((part) => part.length > 0);

export const readJsonOrNull = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.result(request.json);
    return parsed._tag === "Failure" ? null : parsed.success;
  });

export const fileSize = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(path);
    return Number(info.size);
  });
