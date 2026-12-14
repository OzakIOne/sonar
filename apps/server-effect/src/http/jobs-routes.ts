import { Effect, Layer, Option, Predicate, Result, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { launchLibraryScan } from "../background/scan-jobs.ts";
import * as jobs from "../repositories/jobs.ts";
import { waitForJobSignal } from "../repositories/library.ts";
import { requireOwner, requireOwnerMutation } from "./guards.ts";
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
      yield* requireOwner(request, config);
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
      yield* requireOwner(request, config);
      const job = yield* jobs.getJob(pathParam(urlOf(request)));
      if (Option.isNone(job)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "job_not_found", detail: "Unknown job" }),
        );
      }
      return yield* HttpServerResponse.json(job.value);
    }),
  ),
);

const launchScan = (jobId: string, full: boolean) => launchLibraryScan({ jobId, full });

const isTerminalJobState = (state: string): boolean =>
  state === "succeeded" || state === "failed" || state === "canceled";

const waitForJob = Effect.fn("Jobs.waitForJob")(function* (jobId: string) {
  const deadline = Date.now() + 3_600 * 500;
  for (;;) {
    const current = yield* jobs.getJob(jobId);
    if (Option.isSome(current) && isTerminalJobState(current.value.state)) {
      return current.value;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return yield* Effect.fail(
        httpError({ status: 504, code: "scan_timeout", detail: "Scan did not finish in time" }),
      );
    }
    yield* waitForJobSignal(jobId, Math.min(250, remaining));
  }
});

export const scanRoute = HttpRouter.add(
  "POST",
  "/api/v1/library/scan",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerMutation(request, config);

      const url = urlOf(request);
      const wait = url.searchParams.get("wait") === "true";
      const payload = yield* Effect.result(request.json);
      const bodyInput =
        Result.isSuccess(payload) && Predicate.isObjectOrArray(payload.success)
          ? payload.success
          : {};
      const body = yield* Schema.decodeUnknownEffect(ScanRequest)(bodyInput).pipe(
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Invalid scan request" }),
        ),
      );

      const running = yield* jobs.findRunningScan;
      if (Option.isSome(running)) {
        return yield* Effect.fail(
          httpError({
            status: 409,
            code: "scan_already_running",
            detail: "A library scan is already running",
          }),
        );
      }

      const jobId = yield* jobs.createScanJob("scan");
      yield* launchScan(jobId, body.full === true);

      if (wait) {
        const finished = yield* waitForJob(jobId);
        return yield* HttpServerResponse.json(finished);
      }

      const job = yield* jobs.getJob(jobId);
      if (Option.isNone(job)) {
        return yield* Effect.fail(
          httpError({ status: 500, code: "internal_error", detail: "Job vanished after creation" }),
        );
      }
      return yield* HttpServerResponse.json(job.value, { status: 202 });
    }),
  ),
);

export const jobsRoutes = Layer.merge(listJobsRoute, Layer.merge(getJobRoute, scanRoute));
