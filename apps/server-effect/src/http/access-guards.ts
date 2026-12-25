import type { ApiTokenScope, UserRole } from "@sonar/contract/domain";
import { Effect, Option } from "effect";
import type { HttpServerRequest } from "effect/http";
import { Access as SonarAccess, type SonarActor, SonarPolicy } from "../auth/access.ts";
import { invalidApiToken, type Credential, type CredentialOwner } from "../auth/credential.ts";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { apiTokenScopeRank, requireServerKeyScope } from "../auth/server-key.ts";
import { TokenLimiter } from "../auth/token-limiter.ts";
import { hashToken, isApiToken } from "../auth/tokens.ts";
import type { SecurityActor } from "../repositories/security-events.ts";
import { useApiToken } from "../repositories/api-tokens.ts";
import { findOwner } from "../repositories/users.ts";
import { bearerToken } from "./bearer-token.ts";
import { hasServerToken, requireUser, requireUserSession } from "./guards.ts";
import { httpError } from "./problem.ts";

export interface Access {
  readonly user: { readonly id: string; readonly username: string; readonly role: UserRole };
  readonly credential: Credential;
  readonly actor: SecurityActor;
}

/** `ownerId` is null when the server key acts before the setup: there is no log to write to. */
interface OperatorAccess {
  readonly ownerId: string | null;
  readonly actor: SecurityActor;
}

const serverKeyActor = (address: string | null): SecurityActor => ({
  kind: "server_key",
  tokenId: null,
  name: null,
  address,
});

export const credentialOwner = (access: Access): CredentialOwner => ({
  userId: access.user.id,
  credential: access.credential,
});

const requireApiToken = Effect.fn("Access.requireApiToken")(function* (input: {
  readonly token: string;
  readonly scope: ApiTokenScope;
  readonly address: string | null;
}) {
  const found = yield* useApiToken({
    tokenHash: hashToken(input.token),
    address: input.address,
  });
  if (Option.isNone(found)) return yield* Effect.fail(invalidApiToken());
  const { name, scope, tokenId, user, addressAllowed } = found.value;
  if (!addressAllowed) {
    return yield* Effect.fail(
      httpError({
        status: 403,
        code: "address_not_allowed",
        detail: "API token is not allowed from this address",
      }),
    );
  }
  if (apiTokenScopeRank[scope] < apiTokenScopeRank[input.scope]) {
    return yield* Effect.fail(
      httpError({
        status: 403,
        code: "insufficient_scope",
        detail: `API token with the ${input.scope} scope required`,
      }),
    );
  }
  return {
    user,
    credential: { kind: "api-token", tokenId },
    actor: { kind: "api_token", tokenId, name, address: input.address },
  } satisfies Access;
});

const requireServerTokenOwner = Effect.fn("Access.requireServerTokenOwner")(function* (input: {
  readonly address: string | null;
  readonly config: ServerConfigShape;
  readonly scope: ApiTokenScope;
}) {
  yield* requireServerKeyScope({ config: input.config, scope: input.scope });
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
  return {
    user: { id, username, role },
    credential: { kind: "server-token" },
    actor: serverKeyActor(input.address),
  } satisfies Access;
});

const makeGuard = (rule: {
  readonly name: string;
  readonly scope: ApiTokenScope;
  readonly csrf: boolean;
  readonly ownerOnly: boolean;
}) => {
  const authenticate = (request: HttpServerRequest.HttpServerRequest, config: ServerConfigShape) =>
    Effect.gen(function* () {
      const limiter = yield* TokenLimiter;
      const address = Option.getOrNull(request.remoteAddress);
      if (hasServerToken(request, config)) {
        return yield* requireServerTokenOwner({ address, config, scope: rule.scope });
      }
      const token = bearerToken(request);
      if (token !== undefined && isApiToken(token)) {
        return yield* requireApiToken({ token, scope: rule.scope, address }).pipe(
          Effect.tapError((error) =>
            error._tag === "HttpError" && error.code === "invalid_api_token"
              ? limiter.recordFailure({ address, token })
              : Effect.void,
          ),
        );
      }
      const session = yield* (
        rule.csrf ? requireUserSession(request, config) : requireUser(request, config)
      ).pipe(
        Effect.tapError((error) =>
          token !== undefined && error._tag === "HttpError" && error.code === "unauthenticated"
            ? limiter.recordFailure({ address, token })
            : Effect.void,
        ),
      );
      const { id, username, role } = session.user;
      return {
        user: { id, username, role },
        credential: {
          kind: "session",
          token: session.token,
          sessionId: session.session.session_id,
        },
        actor: { kind: "session", tokenId: null, name: null, address },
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
  if (hasServerToken(request, config)) {
    yield* requireServerKeyScope({ config, scope: "full" });
    const owner = yield* findOwner();
    return {
      ownerId: Option.getOrNull(Option.map(owner, ({ id }) => id)),
      actor: serverKeyActor(Option.getOrNull(request.remoteAddress)),
    } satisfies OperatorAccess;
  }
  const access = yield* requireOwnerFullWrite(request, config);
  return { ownerId: access.user.id, actor: access.actor } satisfies OperatorAccess;
});

const policyActorOf = (access: Access): SonarActor =>
  access.credential.kind === "session"
    ? {
        kind: "user",
        userId: access.user.id,
        username: access.user.username,
        role: access.user.role,
        csrfVerified: true,
      }
    : { kind: "api-token" };

export const withOwnerFullWritePolicy = <A, E, R>(input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly config: ServerConfigShape;
  readonly effect: Effect.Effect<A, E, R>;
}) =>
  Effect.gen(function* () {
    const access = yield* requireOwnerFullWrite(input.request, input.config);
    return yield* input.effect.pipe(
      SonarAccess.withPolicy(SonarPolicy.ownerMutation),
      SonarAccess.provide(policyActorOf(access)),
      SonarAccess.denyAs(() => httpError({ status: 403, code: "forbidden", detail: "Owner only" })),
    );
  });
