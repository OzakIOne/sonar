import { Effect, Result } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpError, httpError, problemResponse } from "./problem.ts";

export const respond = <E, R>(
  effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, never, R> =>
  Effect.gen(function* () {
    const result = yield* Effect.result(effect);
    if (Result.isSuccess(result)) return result.success;
    const error = result.failure;
    if (error instanceof HttpError) return problemResponse(error);
    yield* Effect.logError(error);
    return problemResponse(httpError(500, "internal_error", "Unexpected server error"));
  });
