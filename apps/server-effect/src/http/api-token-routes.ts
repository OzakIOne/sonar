import { API_TOKEN_SCOPES } from "@sonar/contract/domain";
import { Effect, Layer, Option, Result, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { normalizeAllowedNetworks } from "../auth/allowed-networks.ts";
import { issueApiToken, revokeApiToken } from "../auth/api-tokens.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { API_TOKENS_PER_ACCOUNT, listApiTokens } from "../repositories/api-tokens.ts";
import { requireFullRead, requireFullWrite } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const API_TOKENS_PATH = "/api/v1/settings/api-tokens";

const CreateApiTokenRequest = Schema.Struct({
  name: Schema.Trim.check(Schema.isBetweenLength(1, 80)),
  scope: Schema.Literals(API_TOKEN_SCOPES),
  expiresInDays: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 }))),
  allowedNetworks: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isBetweenLength(1, 64))).check(Schema.isMaxLength(20)),
  ),
  currentPassword: Schema.optional(Schema.String.check(Schema.isBetweenLength(1, 256))),
});

const tokenIdPath = HttpRouter.schemaPathParams(Schema.Struct({ tokenId: Schema.String }));

const listRoute = HttpRouter.add(
  "GET",
  API_TOKENS_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const session = yield* requireFullRead(request, yield* ServerConfig);
      return yield* HttpServerResponse.json({ items: yield* listApiTokens(session.user.id) });
    }),
  ),
);

const createRoute = HttpRouter.add(
  "POST",
  API_TOKENS_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const session = yield* requireFullWrite(request, yield* ServerConfig);
      const payload = yield* request.json.pipe(
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
        ),
      );
      const body = yield* Schema.decodeUnknownEffect(CreateApiTokenRequest)(payload, {
        onExcessProperty: "error",
      }).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid API token" }),
        ),
      );
      const normalizedNetworks: Result.Result<
        ReadonlyArray<string>,
        string
      > = body.allowedNetworks === undefined
        ? Result.succeed([])
        : normalizeAllowedNetworks(body.allowedNetworks);
      if (Result.isFailure(normalizedNetworks)) {
        return yield* Effect.fail(
          httpError({ status: 422, code: "invalid_body", detail: "Invalid allowed networks" }),
        );
      }
      const created = yield* issueApiToken({
        credential: session.credential,
        userId: session.user.id,
        name: body.name,
        scope: body.scope,
        expiresInDays: body.expiresInDays,
        allowedNetworks: normalizedNetworks.success,
        currentPassword: body.currentPassword,
        actor: session.actor,
      });
      if (Option.isNone(created)) {
        return yield* Effect.fail(
          httpError({
            status: 409,
            code: "api_token_limit",
            detail: `An account keeps at most ${API_TOKENS_PER_ACCOUNT} API tokens`,
          }),
        );
      }
      return yield* HttpServerResponse.json(created.value, { status: 201 }).pipe(
        Effect.map(HttpServerResponse.setHeader("cache-control", "no-store")),
      );
    }),
  ),
);

const revokeRoute = HttpRouter.add(
  "DELETE",
  `${API_TOKENS_PATH}/:tokenId`,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const session = yield* requireFullWrite(request, yield* ServerConfig);
      const { tokenId } = yield* tokenIdPath;
      const removed = yield* revokeApiToken({
        userId: session.user.id,
        tokenId,
        actor: session.actor,
      });
      if (!removed) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "api_token_not_found", detail: "Unknown API token" }),
        );
      }
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const apiTokenRoutes = Layer.mergeAll(listRoute, createRoute, revokeRoute);
