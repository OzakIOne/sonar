import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse, UrlParams } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { authenticateSubsonic } from "../subsonic/auth.ts";
import {
  makeSubsonicParams,
  SubsonicError,
  SubsonicErrorCode,
  type SubsonicObject,
} from "../subsonic/model.ts";
import { HttpError } from "./problem.ts";
import { respond } from "./respond.ts";
import {
  emptySubsonicMethods,
  publicSubsonicMethods,
  refusedSubsonicMethods,
  subsonicMethods,
} from "../subsonic/methods.ts";
import { subsonicFailure, subsonicFormatOf, subsonicOk } from "./subsonic-response.ts";
import { requestUrl } from "./request.ts";

const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";

const isPublicMethod = (name: string): name is keyof typeof publicSubsonicMethods =>
  Object.hasOwn(publicSubsonicMethods, name);

const methodNameOf = (url: URL): string => {
  const last = url.pathname.split("/").at(-1) ?? "";
  return last.endsWith(".view") ? last.slice(0, -".view".length) : last;
};

const paramsOf = (request: HttpServerRequest.HttpServerRequest, url: URL) =>
  Effect.gen(function* () {
    const merged = new URLSearchParams(url.searchParams);
    const contentType = request.headers["content-type"] ?? "";
    if (request.method === "POST" && contentType.startsWith(FORM_CONTENT_TYPE)) {
      const body = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
      for (const [key, value] of new URLSearchParams(body)) merged.append(key, value);
    }
    return makeSubsonicParams(merged);
  });

const asSubsonicError = <E>(error: E) => {
  if (error instanceof SubsonicError) return Effect.succeed(error);
  if (error instanceof HttpError && error.status === 404) {
    return Effect.succeed(
      new SubsonicError({ code: SubsonicErrorCode.notFound, message: error.detail }),
    );
  }
  if (error instanceof HttpError && (error.status < 500 || error.status === 503)) {
    return Effect.succeed(
      new SubsonicError({ code: SubsonicErrorCode.generic, message: error.detail }),
    );
  }
  return Effect.logError("subsonic.failure", error).pipe(
    Effect.as(new SubsonicError({ code: SubsonicErrorCode.generic, message: "Internal error" })),
  );
};

const handleSubsonic = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const url = requestUrl(request);
  const params = yield* paramsOf(request, url);
  const format = subsonicFormatOf(params);
  const reply = (result: SubsonicObject | HttpServerResponse.HttpServerResponse) =>
    HttpServerResponse.isHttpServerResponse(result)
      ? result
      : subsonicOk({ format, serverVersion: config.version, body: result });
  const dispatch = Effect.gen(function* () {
    if (format === "jsonp") {
      return yield* Effect.fail(
        new SubsonicError({ code: SubsonicErrorCode.generic, message: "jsonp is not supported" }),
      );
    }
    const name = methodNameOf(url);
    if (isPublicMethod(name)) return reply(yield* publicSubsonicMethods[name]());
    const user = yield* authenticateSubsonic({
      params,
      ip: Option.getOrNull(request.remoteAddress),
      secret: config.secret,
    });
    const method = Object.hasOwn(subsonicMethods, name) ? subsonicMethods[name] : undefined;
    if (method !== undefined) {
      return reply(yield* method({ params, user, config, request }));
    }
    const empty = Object.hasOwn(emptySubsonicMethods, name)
      ? emptySubsonicMethods[name]
      : undefined;
    if (empty !== undefined) return reply(empty());
    const refused = Object.hasOwn(refusedSubsonicMethods, name)
      ? refusedSubsonicMethods[name]
      : undefined;
    if (refused !== undefined) {
      return yield* Effect.fail(new SubsonicError(refused));
    }
    return yield* Effect.fail(
      new SubsonicError({
        code: SubsonicErrorCode.generic,
        message: `Unsupported method: ${name}`,
      }),
    );
  });
  const failure = <E>(error: E) =>
    asSubsonicError(error).pipe(
      Effect.map((subsonic) =>
        subsonicFailure({ format, serverVersion: config.version, error: subsonic }),
      ),
    );
  return yield* dispatch.pipe(Effect.catch(failure), Effect.catchDefect(failure));
});

export const subsonicRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/rest/:method", respond(handleSubsonic)),
  HttpRouter.add("POST", "/rest/:method", respond(handleSubsonic)),
);

export const subsonicRedactionLayer = Layer.succeed(UrlParams.CurrentRedactedNames, [
  ...UrlParams.CurrentRedactedNames.defaultValue(),
  "p",
  "t",
  "s",
  "apiKey",
  "password",
]);
