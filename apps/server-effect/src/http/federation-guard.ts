import { Effect } from "effect";
import type { HttpServerRequest } from "effect/http";
import { hashToken } from "../auth/tokens.ts";
import { useFederationGrant } from "../repositories/federation-grants.ts";
import { httpError } from "./problem.ts";

const invalidFederationToken = () =>
  httpError({
    status: 401,
    code: "invalid_federation_token",
    detail: "Valid federation bearer token required",
  });

const bearerToken = (request: HttpServerRequest.HttpServerRequest): string | undefined => {
  const header = request.headers["authorization"];
  if (header === undefined) return undefined;
  const separator = header.indexOf(" ");
  if (separator < 1) return undefined;
  if (header.slice(0, separator).toLowerCase() !== "bearer") return undefined;
  const token = header.slice(separator + 1);
  return token.length === 0 ? undefined : token;
};

export const requireFederationGrant = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const token = bearerToken(request);
    if (token === undefined) return yield* Effect.fail(invalidFederationToken());
    const valid = yield* useFederationGrant(hashToken(token));
    if (!valid) return yield* Effect.fail(invalidFederationToken());
  });
