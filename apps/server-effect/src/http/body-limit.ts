import { ByteSize, Effect, Option, Result, Schema } from "effect";
import {
  HttpIncomingMessage,
  HttpServerRequest,
  type HttpServerError,
  HttpServerResponse,
} from "effect/http";
import { makeSubsonicParams, SubsonicErrorCode } from "../subsonic/model.ts";
import { httpError, problemResponse } from "./problem.ts";
import { subsonicFailure, subsonicFormatOf } from "./subsonic-response.ts";

const METHODS_WITHOUT_BODY = new Set(["GET", "HEAD", "OPTIONS"]);

const declaredLength = Schema.decodeUnknownOption(Schema.FiniteFromString);

const isBodyTooLarge = (error: HttpServerError.HttpServerError): boolean =>
  error.reason._tag === "RequestParseError" && error.reason.reason === "BodyTooLarge";

const tooLargeResponse = (input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly maxBodyBytes: number;
  readonly serverVersion: string;
}) => {
  const url = new URL(input.request.url, "http://localhost");
  const detail = `Request body exceeds ${input.maxBodyBytes} bytes`;
  const response =
    url.pathname === "/rest" || url.pathname.startsWith("/rest/")
      ? HttpServerResponse.setStatus(
          subsonicFailure({
            format: subsonicFormatOf(makeSubsonicParams(url.searchParams)),
            serverVersion: input.serverVersion,
            error: { code: SubsonicErrorCode.generic, message: detail },
          }),
          413,
        )
      : problemResponse(httpError(413, "payload_too_large", detail));
  return Effect.logWarning("http.body_too_large").pipe(
    Effect.annotateLogs({
      method: input.request.method,
      path: url.pathname,
      maxBodyBytes: input.maxBodyBytes,
    }),
    Effect.as(response),
  );
};

export const limitRequestBody =
  (options: { readonly maxBodyBytes: number; readonly serverVersion: string }) =>
  <E, R>(
    app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ): Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    E,
    R | HttpServerRequest.HttpServerRequest
  > =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rejection = { request, ...options };
      const declared = declaredLength(request.headers["content-length"]);
      if (Option.isSome(declared) && declared.value > options.maxBodyBytes) {
        return yield* tooLargeResponse(rejection);
      }
      if (METHODS_WITHOUT_BODY.has(request.method)) return yield* app;
      const read = yield* Effect.result(request.arrayBuffer);
      if (Result.isFailure(read) && isBodyTooLarge(read.failure)) {
        return yield* tooLargeResponse(rejection);
      }
      return yield* app;
    }).pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(options.maxBodyBytes)),
    );
