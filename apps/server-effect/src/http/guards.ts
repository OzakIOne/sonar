import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import { deriveCsrfToken, csrfMatches } from "../auth/tokens.ts";
import { requireSession } from "../auth/service.ts";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { httpError } from "./problem.ts";

export const sessionToken = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
): string | undefined => request.cookies[config.sessionCookie];

export const requireUser = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) =>
  Effect.gen(function* () {
    const token = sessionToken(request, config);
    if (token === undefined) {
      return yield* Effect.fail(httpError(401, "unauthenticated", "Session cookie required"));
    }
    const session = yield* requireSession(token);
    return { ...session, token };
  });

export const requireOwner = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) =>
  Effect.gen(function* () {
    const session = yield* requireUser(request, config);
    if (session.user.role !== "owner") {
      return yield* Effect.fail(httpError(403, "forbidden", "Owner only"));
    }
    return session;
  });

export const requireCsrf = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
  token: string,
) =>
  Effect.gen(function* () {
    const expected = deriveCsrfToken(config.secret, token);
    const received = request.headers[config.csrfHeader];
    if (!csrfMatches(expected, received)) {
      return yield* Effect.fail(
        httpError(403, "csrf_missing", "X-Sonar-CSRF header is missing or invalid"),
      );
    }
  });

export const serverConfigOf = ServerConfig;
