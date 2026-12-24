import { Effect, Option } from "effect";
import type { HttpServerRequest } from "effect/http";
import { Access, SonarPolicy } from "../auth/access.ts";
import { TokenLimiter } from "../auth/token-limiter.ts";
import { hashToken } from "../auth/tokens.ts";
import { useFederationGrant } from "../repositories/federation-grants.ts";
import { bearerToken } from "./bearer-token.ts";
import { httpError } from "./problem.ts";

const invalidFederationToken = () =>
  httpError({
    status: 401,
    code: "invalid_federation_token",
    detail: "Valid federation bearer token required",
  });

export const requireFederationGrant = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const token = bearerToken(request);
    const grantValid = token === undefined ? false : yield* useFederationGrant(hashToken(token));
    if (token !== undefined && !grantValid) {
      const limiter = yield* TokenLimiter;
      yield* limiter.recordFailure({
        address: Option.getOrNull(request.remoteAddress),
        token,
      });
    }
    yield* SonarPolicy.federationRead.pipe(
      Access.provide({ kind: "federation", grantValid }),
      Access.denyAs(invalidFederationToken),
    );
  });
