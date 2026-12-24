import { SERVER_KEY_ACCESS, type ServerKeyAccess } from "@sonar/contract/domain";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  apiTokenScopeRank,
  readEffectiveServerKeyAccess,
  updateServerKeyAccess,
} from "../auth/server-key.ts";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { requireOwnerFullRead, requireOwnerFullWrite } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const SERVER_KEY_PATH = "/api/v1/settings/server-key";

const ServerKeyUpdateRequest = Schema.Struct({
  access: Schema.Literals(SERVER_KEY_ACCESS),
});

const describeServerKey = (config: ServerConfigShape) =>
  Effect.gen(function* () {
    const configured = config.apiToken.length > 0;
    const access = configured ? yield* readEffectiveServerKeyAccess(config) : "off";
    return {
      configured,
      access,
      maxAccess: configured ? config.apiTokenScope : "off",
    };
  });

const getServerKeyRoute = HttpRouter.add(
  "GET",
  SERVER_KEY_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerFullRead(request, config);
      return yield* HttpServerResponse.json(yield* describeServerKey(config));
    }),
  ),
);

const updateServerKeyRoute = HttpRouter.add(
  "PUT",
  SERVER_KEY_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const access = yield* requireOwnerFullWrite(request, config);
      const payload = yield* request.json.pipe(
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
        ),
      );
      const body = yield* Schema.decodeUnknownEffect(ServerKeyUpdateRequest)(payload, {
        onExcessProperty: "error",
      }).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "access must be off, read, write or full",
          }),
        ),
      );
      if (config.apiToken.length === 0) {
        return yield* Effect.fail(
          httpError({
            status: 409,
            code: "server_key_not_configured",
            detail: "SONAR_API_TOKEN is not configured",
          }),
        );
      }
      if (exceedsCeiling({ requested: body.access, ceiling: config.apiTokenScope })) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_body",
            detail: `access cannot exceed ${config.apiTokenScope}`,
          }),
        );
      }
      yield* updateServerKeyAccess({
        config,
        access: body.access,
        actor: access.actor,
        userId: access.user.id,
      });
      return yield* HttpServerResponse.json(yield* describeServerKey(config));
    }),
  ),
);

const exceedsCeiling = (input: {
  readonly requested: ServerKeyAccess;
  readonly ceiling: ServerKeyAccess;
}): boolean => {
  if (input.requested === "off") return false;
  if (input.ceiling === "off") return true;
  return apiTokenScopeRank[input.requested] > apiTokenScopeRank[input.ceiling];
};

export const serverKeyRoutes = Layer.mergeAll(getServerKeyRoute, updateServerKeyRoute);
