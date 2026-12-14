import { realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { BackgroundRuntime } from "../background/runtime.ts";
import { runYtmusicImport } from "../imports/ytmusic.ts";
import * as imports from "../repositories/imports.ts";
import { finishJob, startJob } from "../repositories/library.ts";
import { requireOwner, requireOwnerSession } from "./guards.ts";
import { limitParam, offsetParam, textParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const urlOf = (request: HttpServerRequest.HttpServerRequest): URL =>
  new URL(request.url, "http://localhost");

const readJson = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.result(request.json);
    return parsed._tag === "Failure" ? null : parsed.success;
  });

const withinImportRoot = (root: string, candidate: string): boolean =>
  candidate === root || candidate.startsWith(`${root}${sep}`);

const resolveImportPath = (config: ServerConfigShape, raw: string) =>
  Effect.gen(function* () {
    const root = resolve(config.importDir);
    const target = resolve(raw);
    if (!withinImportRoot(root, target)) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "import_path_forbidden",
          detail: "Import path must live under SONAR_IMPORT_DIR",
        }),
      );
    }
    const actual = yield* Effect.tryPromise({
      try: () => realpath(target),
      catch: () =>
        httpError({
          status: 422,
          code: "import_source_missing",
          detail: "Import file is not readable",
        }),
    });
    const realRootResult = yield* Effect.result(
      Effect.tryPromise({
        try: () => realpath(root),
        catch: () => new Error("import root missing"),
      }),
    );
    const realRoot = realRootResult._tag === "Success" ? realRootResult.success : root;
    if (!withinImportRoot(realRoot, actual)) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "import_path_forbidden",
          detail: "Import path escapes SONAR_IMPORT_DIR",
        }),
      );
    }
    return actual;
  });

const ImportRequest = Schema.Struct({
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  takeoutPath: Schema.optional(Schema.String),
});

export const startImportRoute = HttpRouter.add(
  "POST",
  "/api/v1/imports/ytmusic",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireOwnerSession(request, config);
      const body = yield* Schema.decodeUnknownEffect(ImportRequest)(yield* readJson(request)).pipe(
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Invalid import request" }),
        ),
      );
      if (body.headers !== undefined && body.takeoutPath !== undefined) {
        return yield* Effect.fail(
          httpError({
            status: 400,
            code: "invalid_body",
            detail: "Send headers or takeoutPath, not both",
          }),
        );
      }
      if (body.headers !== undefined) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "import_requires_export",
            detail: "Network import is not implemented; provide a Takeout export",
          }),
        );
      }
      const rawPath =
        body.takeoutPath ?? (config.ytmusicImportPath.length > 0 ? config.ytmusicImportPath : null);
      if (rawPath === null || rawPath.length === 0) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "import_source_missing",
            detail: "No import source configured",
          }),
        );
      }
      const path = yield* resolveImportPath(config, rawPath);
      const jobId = yield* startJob("import");
      const importId = yield* imports.insertImport({ userId: session.user.id, jobId });
      const background = yield* BackgroundRuntime;
      yield* background.spawn(
        Effect.gen(function* () {
          const result = yield* Effect.result(
            runYtmusicImport({ importId, path, userId: session.user.id }),
          );
          yield* finishJob({
            id: jobId,
            state: result._tag === "Success" ? "succeeded" : "failed",
            result,
            errorCode: null,
          });
        }),
      );
      return yield* HttpServerResponse.json({ importId, jobId }, { status: 202 });
    }),
  ),
);

export const listImportsRoute = HttpRouter.add(
  "GET",
  "/api/v1/imports",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwner(request, config);
      const params = urlOf(request).searchParams;
      const result = yield* imports.listImports({
        status: textParam(params, "status"),
        limit: yield* limitParam(params),
        offset: yield* offsetParam(params),
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const getImportRoute = HttpRouter.add(
  "GET",
  "/api/v1/imports/:importId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwner(request, config);
      const parts = urlOf(request)
        .pathname.split("/")
        .filter((part) => part.length > 0);
      const found = yield* imports.getImport(parts[parts.length - 1] ?? "");
      if (found._tag === "None") {
        return yield* Effect.fail(
          httpError({ status: 404, code: "import_not_found", detail: "Unknown import" }),
        );
      }
      return yield* HttpServerResponse.json(found.value);
    }),
  ),
);

export const importRoutes = Layer.mergeAll(startImportRoute, listImportsRoute, getImportRoute);
