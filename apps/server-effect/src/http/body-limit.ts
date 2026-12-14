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

const isSubsonicPath = (pathname: string): boolean =>
  pathname === "/rest" || pathname.startsWith("/rest/");

const errorResponse = (input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly serverVersion: string;
  readonly status: number;
  readonly code: string;
  readonly detail: string;
}) => {
  const parsedUrl = HttpServerRequest.toURL(input.request);
  if (Option.isSome(parsedUrl) && isSubsonicPath(parsedUrl.value.pathname)) {
    return {
      path: parsedUrl.value.pathname,
      response: HttpServerResponse.setStatus(
        subsonicFailure({
          format: subsonicFormatOf(makeSubsonicParams(parsedUrl.value.searchParams)),
          serverVersion: input.serverVersion,
          error: { code: SubsonicErrorCode.generic, message: input.detail },
        }),
        input.status,
      ),
    };
  }
  return {
    path: Option.match(parsedUrl, {
      onNone: () => input.request.url,
      onSome: (url) => url.pathname,
    }),
    response: problemResponse(
      httpError({ status: input.status, code: input.code, detail: input.detail }),
    ),
  };
};

const tooLargeResponse = (input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly maxBodyBytes: number;
  readonly serverVersion: string;
}) => {
  const detail = `Request body exceeds ${input.maxBodyBytes} bytes`;
  const { path, response } = errorResponse({
    request: input.request,
    serverVersion: input.serverVersion,
    status: 413,
    code: "payload_too_large",
    detail,
  });
  return Effect.logWarning("http.body_too_large").pipe(
    Effect.annotateLogs({
      method: input.request.method,
      path,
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
      if (Result.isFailure(read)) {
        if (isBodyTooLarge(read.failure)) return yield* tooLargeResponse(rejection);
        return errorResponse({
          request,
          serverVersion: options.serverVersion,
          status: 400,
          code: "invalid_body",
          detail: "Malformed request body",
        }).response;
      }
      return yield* app;
    }).pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(options.maxBodyBytes)),
    );
