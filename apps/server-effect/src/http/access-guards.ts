import type { ApiTokenScope, UserRole } from "@sonar/contract/domain";
import { Effect, Option } from "effect";
import type { HttpServerRequest } from "effect/http";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { hashToken, isApiToken } from "../auth/tokens.ts";
import { useApiToken } from "../repositories/api-tokens.ts";
import { bearerToken } from "./bearer-token.ts";
import { requireOwnerSession, requireUser, requireUserSession } from "./guards.ts";
import { httpError } from "./problem.ts";

interface Access {
  readonly user: { readonly id: string; readonly role: UserRole };
}

const personalToken = (request: HttpServerRequest.HttpServerRequest): string | undefined => {
  const token = bearerToken(request);
  return token !== undefined && isApiToken(token) ? token : undefined;
};

const requireApiToken = Effect.fn("Access.requireApiToken")(function* (input: {
  readonly token: string;
  readonly scope: ApiTokenScope;
}) {
  const access = yield* useApiToken(hashToken(input.token));
  if (Option.isNone(access)) {
    return yield* Effect.fail(
      httpError({
        status: 401,
        code: "invalid_api_token",
        detail: "API token is unknown, expired or revoked",
      }),
    );
  }
  if (input.scope === "write" && access.value.scope !== "write") {
    return yield* Effect.fail(
      httpError({
        status: 403,
        code: "insufficient_scope",
        detail: "API token with the write scope required",
      }),
    );
  }
  return { user: access.value.user } satisfies Access;
});

const toAccess = (session: Access): Access => ({
  user: { id: session.user.id, role: session.user.role },
});

export const requireReader = Effect.fn("Access.requireReader")(function* (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) {
  const token = personalToken(request);
  if (token !== undefined) return yield* requireApiToken({ token, scope: "read" });
  return toAccess(yield* requireUser(request, config));
});

export const requirePostReader = Effect.fn("Access.requirePostReader")(function* (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) {
  const token = personalToken(request);
  if (token !== undefined) return yield* requireApiToken({ token, scope: "read" });
  return toAccess(yield* requireUserSession(request, config));
});

export const requireWriter = Effect.fn("Access.requireWriter")(function* (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) {
  const token = personalToken(request);
  if (token !== undefined) return yield* requireApiToken({ token, scope: "write" });
  return toAccess(yield* requireUserSession(request, config));
});

export const requireOwnerWriter = Effect.fn("Access.requireOwnerWriter")(function* (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) {
  const token = personalToken(request);
  if (token === undefined) return toAccess(yield* requireOwnerSession(request, config));
  const access = yield* requireApiToken({ token, scope: "write" });
  if (access.user.role !== "owner") {
    return yield* Effect.fail(httpError({ status: 403, code: "forbidden", detail: "Owner only" }));
  }
  return access;
});
