import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { createSessionToken, hashToken } from "../auth/tokens.ts";
import { createFederationGrant, revokeFederationGrant } from "../federation/grants.ts";
import { requireServerOperator } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const GrantName = Schema.Trim.check(Schema.isBetweenLength(1, 80));

const CreateGrantRequest = Schema.Struct({
  name: GrantName,
});

const grantIdPath = HttpRouter.schemaPathParams(Schema.Struct({ grantId: Schema.String }));

const createGrantRoute = HttpRouter.add(
  "POST",
  "/api/v1/federation/grants",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const access = yield* requireServerOperator(request, config);
      const payload = yield* request.json.pipe(
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
        ),
      );
      const body = yield* Schema.decodeUnknownEffect(CreateGrantRequest)(payload, {
        onExcessProperty: "error",
      }).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid federation grant" }),
        ),
      );
      const token = createSessionToken();
      const grant = yield* createFederationGrant({
        ownerId: access.ownerId,
        actor: access.actor,
        name: body.name,
        tokenHash: hashToken(token),
      });
      return yield* HttpServerResponse.json({ grant, token }, { status: 201 }).pipe(
        Effect.map(HttpServerResponse.setHeader("cache-control", "no-store")),
      );
    }),
  ),
);

const deleteGrantRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/federation/grants/:grantId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const access = yield* requireServerOperator(request, config);
      const { grantId } = yield* grantIdPath;
      const removed = yield* revokeFederationGrant({
        ownerId: access.ownerId,
        actor: access.actor,
        grantId,
      });
      if (!removed) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "grant_not_found", detail: "Unknown federation grant" }),
        );
      }
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const federationGrantRoutes = Layer.mergeAll(createGrantRoute, deleteGrantRoute);
