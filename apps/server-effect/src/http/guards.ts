import { timingSafeEqual } from "node:crypto";
import { Effect } from "effect";
import type { HttpServerRequest } from "effect/http";
import { Access, type SonarActor, SonarPolicy } from "../auth/access.ts";
import { deriveCsrfToken, csrfMatches } from "../auth/tokens.ts";
import { requireSession } from "../auth/service.ts";
import type { ServerConfigShape } from "../auth/server-config.ts";
import type { UserRow } from "../repositories/users.ts";
import { httpError } from "./problem.ts";

export const sessionToken = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
): string | undefined => request.cookies[config.sessionCookie];

const unauthenticated = () =>
  httpError({ status: 401, code: "unauthenticated", detail: "Session cookie required" });

const ownerOnly = () => httpError({ status: 403, code: "forbidden", detail: "Owner only" });

const csrfMissing = () =>
  httpError({
    status: 403,
    code: "csrf_missing",
    detail: "X-Sonar-CSRF header is missing or invalid",
  });

const userActor = (input: {
  readonly user: UserRow;
  readonly csrfVerified: boolean;
}): SonarActor => ({
  kind: "user",
  userId: input.user.id,
  username: input.user.username,
  role: input.user.role === "owner" ? "owner" : "member",
  csrfVerified: input.csrfVerified,
});

export const requireUser = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) =>
  Effect.gen(function* () {
    const token = sessionToken(request, config);
    if (token === undefined) {
      return yield* SonarPolicy.authenticatedUser.pipe(
        Access.provide({ kind: "anonymous" }),
        Access.denyAs(unauthenticated),
        Effect.andThen(Effect.fail(unauthenticated())),
      );
    }
    const session = yield* requireSession(token);
    const actor = userActor({ user: session.user, csrfVerified: false });
    yield* SonarPolicy.authenticatedUser.pipe(
      Access.provide(actor),
      Access.denyAs(unauthenticated),
    );
    return { ...session, token };
  });

export const requireOwner = (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) =>
  Effect.gen(function* () {
    const session = yield* requireUser(request, config);
    const actor = userActor({ user: session.user, csrfVerified: false });
    yield* SonarPolicy.ownerRead.pipe(Access.provide(actor), Access.denyAs(ownerOnly));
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
    const verified = csrfMatches(expected, received);
    yield* SonarPolicy.csrfVerified.pipe(
      Access.provide({
        kind: "user",
        userId: "",
        username: "",
        role: "member",
        csrfVerified: verified,
      }),
      Access.denyAs(csrfMissing),
    );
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
      yield* SonarPolicy.ownerMutation.pipe(
        Access.provide({ kind: "api-token" }),
        Access.denyAs(ownerOnly),
      );
      return { kind: "api-token" } satisfies MutationActor;
    }
    const session = yield* requireOwner(request, config);
    yield* requireCsrf({ request, config, token: session.token });
    const actor = userActor({ user: session.user, csrfVerified: true });
    yield* SonarPolicy.ownerMutation.pipe(Access.provide(actor), Access.denyAs(ownerOnly));
    return { kind: "session", user: session.user, token: session.token } satisfies MutationActor;
  });

export const withOwnerMutationPolicy = <A, E, R>(input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly config: ServerConfigShape;
  readonly effect: Effect.Effect<A, E, R>;
}) =>
  Effect.gen(function* () {
    const actor: SonarActor = hasValidApiToken(input.request, input.config)
      ? { kind: "api-token" }
      : yield* Effect.gen(function* () {
          const session = yield* requireOwner(input.request, input.config);
          yield* requireCsrf({
            request: input.request,
            config: input.config,
            token: session.token,
          });
          return userActor({ user: session.user, csrfVerified: true });
        });
    return yield* input.effect.pipe(
      Access.withPolicy(SonarPolicy.ownerMutation),
      Access.provide(actor),
      Access.denyAs(ownerOnly),
    );
  });
