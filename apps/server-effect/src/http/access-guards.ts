import type { ApiTokenScope, UserRole } from "@sonar/contract/domain";
import { Effect, Option } from "effect";
import type { HttpServerRequest } from "effect/http";
import { invalidApiToken, type Credential, type CredentialOwner } from "../auth/credential.ts";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { hashToken, isApiToken } from "../auth/tokens.ts";
import { useApiToken } from "../repositories/api-tokens.ts";
import { findOwner } from "../repositories/users.ts";
import { bearerToken } from "./bearer-token.ts";
import { hasServerToken, requireUser, requireUserSession } from "./guards.ts";
import { httpError } from "./problem.ts";

export interface Access {
  readonly user: { readonly id: string; readonly username: string; readonly role: UserRole };
  readonly credential: Credential;
}

export const credentialOwner = (access: Access): CredentialOwner => ({
  userId: access.user.id,
  credential: access.credential,
});

const SCOPE_RANK: Readonly<Record<ApiTokenScope, number>> = { read: 0, write: 1, full: 2 };

const requireApiToken = Effect.fn("Access.requireApiToken")(function* (input: {
  readonly token: string;
  readonly scope: ApiTokenScope;
}) {
  const found = yield* useApiToken(hashToken(input.token));
  if (Option.isNone(found)) return yield* Effect.fail(invalidApiToken());
  const { scope, tokenId, user } = found.value;
  if (SCOPE_RANK[scope] < SCOPE_RANK[input.scope]) {
    return yield* Effect.fail(
      httpError({
        status: 403,
        code: "insufficient_scope",
        detail: `API token with the ${input.scope} scope required`,
      }),
    );
  }
  return { user, credential: { kind: "api-token", tokenId } } satisfies Access;
});

const requireServerTokenOwner = Effect.fn("Access.requireServerTokenOwner")(function* () {
  const owner = yield* findOwner();
  if (Option.isNone(owner)) {
    return yield* Effect.fail(
      httpError({
        status: 401,
        code: "unauthenticated",
        detail: "SONAR_API_TOKEN acts as the owner account: finish the setup first",
      }),
    );
  }
  const { id, username, role } = owner.value;
  return { user: { id, username, role }, credential: { kind: "server-token" } } satisfies Access;
});

const makeGuard = (rule: {
  readonly name: string;
  readonly scope: ApiTokenScope;
  readonly csrf: boolean;
  readonly ownerOnly: boolean;
}) => {
  const authenticate = (request: HttpServerRequest.HttpServerRequest, config: ServerConfigShape) =>
    Effect.gen(function* () {
      if (hasServerToken(request, config)) return yield* requireServerTokenOwner();
      const token = bearerToken(request);
      if (token !== undefined && isApiToken(token)) {
        return yield* requireApiToken({ token, scope: rule.scope });
      }
      const session = yield* rule.csrf
        ? requireUserSession(request, config)
        : requireUser(request, config);
      const { id, username, role } = session.user;
      return {
        user: { id, username, role },
        credential: {
          kind: "session",
          token: session.token,
          sessionId: session.session.session_id,
        },
      } satisfies Access;
    });
  return Effect.fn(`Access.${rule.name}`)(function* (
    request: HttpServerRequest.HttpServerRequest,
    config: ServerConfigShape,
  ) {
    const access: Access = yield* authenticate(request, config);
    if (rule.ownerOnly && access.user.role !== "owner") {
      return yield* Effect.fail(
        httpError({ status: 403, code: "forbidden", detail: "Owner only" }),
      );
    }
    return access;
  });
};

export const requireReader = makeGuard({
  name: "requireReader",
  scope: "read",
  csrf: false,
  ownerOnly: false,
});

export const requirePostReader = makeGuard({
  name: "requirePostReader",
  scope: "read",
  csrf: true,
  ownerOnly: false,
});

export const requireWriter = makeGuard({
  name: "requireWriter",
  scope: "write",
  csrf: true,
  ownerOnly: false,
});

export const requireOwnerWriter = makeGuard({
  name: "requireOwnerWriter",
  scope: "write",
  csrf: true,
  ownerOnly: true,
});

export const requireFullRead = makeGuard({
  name: "requireFullRead",
  scope: "full",
  csrf: false,
  ownerOnly: false,
});

export const requireFullWrite = makeGuard({
  name: "requireFullWrite",
  scope: "full",
  csrf: true,
  ownerOnly: false,
});

export const requireOwnerFullRead = makeGuard({
  name: "requireOwnerFullRead",
  scope: "full",
  csrf: false,
  ownerOnly: true,
});

export const requireOwnerFullWrite = makeGuard({
  name: "requireOwnerFullWrite",
  scope: "full",
  csrf: true,
  ownerOnly: true,
});

export const requireServerOperator = Effect.fn("Access.requireServerOperator")(function* (
  request: HttpServerRequest.HttpServerRequest,
  config: ServerConfigShape,
) {
  if (hasServerToken(request, config)) return;
  yield* requireOwnerFullWrite(request, config);
});
