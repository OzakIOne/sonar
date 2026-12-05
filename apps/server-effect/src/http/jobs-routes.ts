import { Duration, Effect, Layer, Metric, Option, Result, Schedule, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { BackgroundRuntime } from "../background/runtime.ts";
import { scanDuration, scanRuns } from "../observability/metrics.ts";
import { scanLibrary } from "../library/scan.ts";
import * as jobs from "../repositories/jobs.ts";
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
        return yield* Effect.fail(httpError(404, "job_not_found", "Unknown job"));
      }
      return yield* HttpServerResponse.json(job.value);
    }),
  ),
);

const launchScan = (jobId: string, full: boolean) =>
  Effect.gen(function* () {
    const background = yield* BackgroundRuntime;
    yield* background.spawn(
      Effect.timed(scanLibrary({ jobId, full })).pipe(
        Effect.withSpan("library.scan"),
        Effect.tap(([duration]) => Metric.update(scanDuration, Duration.toMillis(duration))),
        Effect.tap(() => Metric.update(scanRuns, 1)),
        Effect.asVoid,
      ),
    );
  });

const isTerminalJobState = (state: string): boolean =>
  state === "succeeded" || state === "failed" || state === "canceled";

const waitForJob = Effect.fn("Jobs.waitForJob")(function* (jobId: string) {
  const job = yield* jobs.getJob(jobId).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("500 millis"),
      times: 3600,
      until: (current) => Option.isSome(current) && isTerminalJobState(current.value.state),
    }),
  );
  if (Option.isSome(job) && isTerminalJobState(job.value.state)) {
    return job.value;
  }
  return yield* Effect.fail(httpError(504, "scan_timeout", "Scan did not finish in time"));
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
      yield* launchScan(jobId, body.full === true);

      if (wait) {
        const finished = yield* waitForJob(jobId);
        return yield* HttpServerResponse.json(finished);
      }

      const job = yield* jobs.getJob(jobId);
      if (Option.isNone(job)) {
        return yield* Effect.fail(httpError(500, "internal_error", "Job vanished after creation"));
      }
      return yield* HttpServerResponse.json(job.value, { status: 202 });
    }),
  ),
);

export const jobsRoutes = Layer.merge(listJobsRoute, Layer.merge(getJobRoute, scanRoute));
