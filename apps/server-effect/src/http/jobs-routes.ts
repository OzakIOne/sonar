import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, Option, Result, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { scanLibrary } from "../library/scan.ts";
import * as jobs from "../repositories/jobs.ts";
import { requireCsrf, requireUser, sessionToken } from "./guards.ts";
import { limitParam, offsetParam, textParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const urlOf = (request: HttpServerRequest.HttpServerRequest): URL =>
  new URL(request.url, "http://localhost");

const pathParam = (url: URL): string => url.pathname.slice(url.pathname.lastIndexOf("/") + 1);

const ScanRequest = Schema.Struct({
  paths: Schema.optional(Schema.Array(Schema.String)),
  full: Schema.optional(Schema.Boolean),
});

export const listJobsRoute = HttpRouter.add(
  "GET",
  "/api/v1/jobs",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const params = urlOf(request).searchParams;
      const state = textParam(params, "state");
      const kind = textParam(params, "kind");
      const limit = yield* limitParam(params);
      const offset = yield* offsetParam(params);
      const result = yield* jobs.listJobs({ state, kind, limit, offset });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const getJobRoute = HttpRouter.add(
  "GET",
  "/api/v1/jobs/:jobId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const job = yield* jobs.getJob(pathParam(urlOf(request)));
      if (Option.isNone(job)) {
        return yield* Effect.fail(httpError(404, "job_not_found", "Unknown job"));
      }
      return yield* HttpServerResponse.json(job.value);
    }),
  ),
);

export const scanRoute = HttpRouter.add(
  "POST",
  "/api/v1/library/scan",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireUser(request, config);
      const token = sessionToken(request, config) ?? "";
      yield* requireCsrf(request, config, token);

      const url = urlOf(request);
      const wait = url.searchParams.get("wait") === "true";
      const payload = yield* Effect.result(request.json);
      const bodyInput =
        Result.isSuccess(payload) && typeof payload.success === "object" && payload.success !== null
          ? payload.success
          : {};
      const body = yield* Schema.decodeUnknownEffect(ScanRequest)(bodyInput).pipe(
        Effect.mapError(() => httpError(400, "invalid_body", "Invalid scan request")),
      );

      const running = yield* jobs.findRunningScan;
      if (Option.isSome(running)) {
        return yield* Effect.fail(
          httpError(409, "scan_already_running", "A library scan is already running"),
        );
      }

      const jobId = yield* jobs.createScanJob("scan");

      if (wait) {
        yield* scanLibrary({ jobId, full: body.full === true });
      } else {
        const backgroundServices = Layer.merge(
          databaseLayer({ filename: config.databasePath }),
          Layer.merge(serverConfigLayer(config), NodeFileSystem.layer),
        );
        yield* Effect.forkDetach(
          Effect.provide(scanLibrary({ jobId, full: body.full === true }), backgroundServices),
        );
      }

      const job = yield* jobs.getJob(jobId);
      if (Option.isNone(job)) {
        return yield* Effect.fail(httpError(500, "internal_error", "Job vanished after creation"));
      }
      return yield* HttpServerResponse.json(job.value, { status: wait ? 200 : 202 });
    }),
  ),
);

export const jobsRoutes = Layer.merge(listJobsRoute, Layer.merge(getJobRoute, scanRoute));
