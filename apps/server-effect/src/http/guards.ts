import { timingSafeEqual } from "node:crypto";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import { deriveCsrfToken, csrfMatches } from "../auth/tokens.ts";
import { requireSession } from "../auth/service.ts";
import type { ServerConfigShape } from "../auth/server-config.ts";
import type { UserRow } from "../repositories/users.ts";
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
      return yield* Effect.fail(
        httpError({ status: 401, code: "unauthenticated", detail: "Session cookie required" }),
      );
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
      return yield* Effect.fail(
        httpError({ status: 403, code: "forbidden", detail: "Owner only" }),
      );
    }
    return session;
  });

export const requireCsrf = (input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly config: ServerConfigShape;
  readonly token: string;
}) =>
  Effect.gen(function* () {
    const expected = deriveCsrfToken(input.config.secret, input.token);
    const received = input.request.headers[input.config.csrfHeader];
    if (!csrfMatches(expected, received)) {
      return yield* Effect.fail(
        httpError({
          status: 403,
          code: "csrf_missing",
          detail: "X-Sonar-CSRF header is missing or invalid",
        }),
      );
    }
  });

export const requireUserSession = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) =>
  Effect.gen(function* () {
    const session = yield* requireUser(request, config);
    yield* requireCsrf({ request, config, token: session.token });
    return session;
  });

export const requireOwnerSession = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) =>
  Effect.gen(function* () {
    const session = yield* requireOwner(request, config);
    yield* requireCsrf({ request, config, token: session.token });
    return session;
  });

type MutationActor =
  | { readonly kind: "api-token" }
  | { readonly kind: "session"; readonly user: UserRow; readonly token: string };

const hasValidApiToken = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
): boolean => {
  if (config.apiToken.length === 0) return false;
  const header = request.headers["authorization"];
  if (header === undefined) return false;
  const separator = header.indexOf(" ");
  if (separator < 1) return false;
  if (header.slice(0, separator).toLowerCase() !== "bearer") return false;
  const received = Buffer.from(header.slice(separator + 1));
  const expected = Buffer.from(config.apiToken);
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
};

export const requireOwnerMutation = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) =>
  Effect.gen(function* () {
    if (hasValidApiToken(request, config)) {
      return { kind: "api-token" } satisfies MutationActor;
    }
    const session = yield* requireOwner(request, config);
    yield* requireCsrf({ request, config, token: session.token });
    return { kind: "session", user: session.user, token: session.token } satisfies MutationActor;
  });
