import { realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, serverConfigLayer, type ServerConfigShape } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runYtmusicImport } from "../imports/ytmusic.ts";
import * as imports from "../repositories/imports.ts";
import { finishJob, startJob } from "../repositories/library.ts";
import { requireCsrf, requireUser, sessionToken } from "./guards.ts";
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

const requireOwnerMutation = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) =>
  Effect.gen(function* () {
    const session = yield* requireUser(request, config);
    const token = sessionToken(request, config) ?? "";
    yield* requireCsrf(request, config, token);
    if (session.user.role !== "owner") {
      return yield* Effect.fail(httpError(403, "forbidden", "Owner only"));
    }
    return session;
  });

const withinImportRoot = (root: string, candidate: string): boolean =>
  candidate === root || candidate.startsWith(`${root}${sep}`);

const resolveImportPath = (config: ServerConfigShape, raw: string) =>
  Effect.gen(function* () {
    const root = resolve(config.importDir);
    const target = resolve(raw);
    if (!withinImportRoot(root, target)) {
      return yield* Effect.fail(
        httpError(422, "import_path_forbidden", "Import path must live under SONAR_IMPORT_DIR"),
      );
    }
    const actual = yield* Effect.tryPromise({
      try: () => realpath(target),
      catch: () => httpError(422, "import_source_missing", "Import file is not readable"),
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
        httpError(422, "import_path_forbidden", "Import path escapes SONAR_IMPORT_DIR"),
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
      const session = yield* requireOwnerMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(ImportRequest)(yield* readJson(request)).pipe(
        Effect.mapError(() => httpError(400, "invalid_body", "Invalid import request")),
      );
      if (body.headers !== undefined && body.takeoutPath !== undefined) {
        return yield* Effect.fail(
          httpError(400, "invalid_body", "Send headers or takeoutPath, not both"),
        );
      }
      if (body.headers !== undefined) {
        return yield* Effect.fail(
          httpError(
            422,
            "import_requires_export",
            "Network import is not implemented; provide a Takeout export",
          ),
        );
      }
      const rawPath =
        body.takeoutPath ?? (config.ytmusicImportPath.length > 0 ? config.ytmusicImportPath : null);
      if (rawPath === null || rawPath.length === 0) {
        return yield* Effect.fail(
          httpError(422, "import_source_missing", "No import source configured"),
        );
      }
      const path = yield* resolveImportPath(config, rawPath);
      const jobId = yield* startJob("import");
      const importId = yield* imports.insertImport({ userId: session.user.id, jobId });
      yield* Effect.forkDetach(
        Effect.provide(
          Effect.gen(function* () {
            const result = yield* Effect.result(
              runYtmusicImport({ importId, path, userId: session.user.id }),
            );
            yield* finishJob(
              jobId,
              result._tag === "Success" ? "succeeded" : "failed",
              result,
              null,
            );
          }),
          Layer.merge(
            databaseLayer({ filename: config.databasePath }),
            Layer.merge(serverConfigLayer(config), NodeFileSystem.layer),
          ),
        ),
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
      yield* requireUser(request, config);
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
      yield* requireUser(request, config);
      const parts = urlOf(request)
        .pathname.split("/")
        .filter((part) => part.length > 0);
      const found = yield* imports.getImport(parts[parts.length - 1] ?? "");
      if (found._tag === "None") {
        return yield* Effect.fail(httpError(404, "import_not_found", "Unknown import"));
      }
      return yield* HttpServerResponse.json(found.value);
    }),
  ),
);

export const importRoutes = Layer.mergeAll(startImportRoute, listImportsRoute, getImportRoute);
