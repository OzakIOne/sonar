import { Duration, Effect, Metric, Result, Tracer } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { uuidv7 } from "../ids.ts";
import { httpRequestDuration, httpRequests } from "../observability/metrics.ts";
import { HttpError, httpError, problemResponse } from "./problem.ts";
import { requestUrl } from "./request.ts";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/u;

const safeRequestId = (raw: string | undefined): string =>
  raw !== undefined && REQUEST_ID_PATTERN.test(raw) ? raw : uuidv7();

const statusOf = <E>(error: E): number => (error instanceof HttpError ? error.status : 500);

export const respond = <E, R>(
  effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  Exclude<R, Tracer.ParentSpan> | HttpServerRequest.HttpServerRequest
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const requestId = safeRequestId(request.headers["x-request-id"]);
    const method = request.method;
    const path = requestUrl(request).pathname;
    const [duration, result] = yield* Effect.timed(
      Effect.result(
        effect.pipe(
          Effect.withSpan("http.request", {
            attributes: {
              "http.method": method,
              "http.route": path,
              "http.request_id": requestId,
            },
          }),
          Effect.annotateLogs({ requestId, method, path }),
        ),
      ),
    );
    let response: HttpServerResponse.HttpServerResponse;
    let status: number;
    if (Result.isSuccess(result)) {
      response = result.success;
      status = response.status;
    } else {
      const failure = result.failure;
      status = statusOf(failure);
      response = problemResponse(
        failure instanceof HttpError
          ? failure
          : httpError({ status: 500, code: "internal_error", detail: "Unexpected server error" }),
      );
      if (!(failure instanceof HttpError)) {
        yield* Effect.logError(failure).pipe(Effect.annotateLogs({ requestId, method, path }));
      }
    }
    yield* Metric.update(
      Metric.withAttributes(httpRequests, { method, status: String(status) }),
      1,
    );
    yield* Metric.update(httpRequestDuration, Duration.toMillis(duration));
    yield* Effect.logInfo("http.request").pipe(
      Effect.annotateLogs({
        requestId,
        method,
        path,
        status,
        durationMs: Math.round(Duration.toMillis(duration)),
      }),
    );
    if (
      method === "GET" &&
      path.startsWith("/api/v1/") &&
      response.headers["content-type"]?.startsWith("application/json") === true
    ) {
      response = HttpServerResponse.setHeader(response, "cache-control", "private, no-store");
    }
    return HttpServerResponse.setHeader(response, "x-request-id", requestId);
  });
