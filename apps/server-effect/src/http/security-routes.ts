import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { listExpiringApiTokens } from "../repositories/api-tokens.ts";
import {
  listSecurityEvents,
  listUnseenSecurityAlerts,
  markSecurityEventsSeen,
} from "../repositories/security-events.ts";
import { requireFullRead } from "./access-guards.ts";
import { requireUserSession } from "./guards.ts";
import { limitParam, offsetParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { requestUrl } from "./request.ts";
import { respond } from "./respond.ts";

const EVENTS_PATH = "/api/v1/settings/security-events";
const ALERTS_PATH = "/api/v1/settings/security-alerts";
const SEEN_PATH = "/api/v1/settings/security-alerts/seen";

const EventId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
);

const SeenRequest = Schema.Struct({
  eventIds: Schema.Array(EventId).check(Schema.isMinLength(1)).check(Schema.isMaxLength(50)),
});

const eventsRoute = HttpRouter.add(
  "GET",
  EVENTS_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const access = yield* requireFullRead(request, yield* ServerConfig);
      const url = requestUrl(request);
      const limit = yield* limitParam(url.searchParams);
      const offset = yield* offsetParam(url.searchParams);
      const list = yield* listSecurityEvents({ userId: access.user.id, limit, offset });
      return yield* HttpServerResponse.json(list).pipe(
        Effect.map(HttpServerResponse.setHeader("cache-control", "no-store")),
      );
    }),
  ),
);

const alertsRoute = HttpRouter.add(
  "GET",
  ALERTS_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const access = yield* requireFullRead(request, yield* ServerConfig);
      const events = yield* listUnseenSecurityAlerts(access.user.id);
      const expiringTokens = yield* listExpiringApiTokens(access.user.id);
      return yield* HttpServerResponse.json({ events, expiringTokens }).pipe(
        Effect.map(HttpServerResponse.setHeader("cache-control", "no-store")),
      );
    }),
  ),
);

const seenRoute = HttpRouter.add(
  "POST",
  SEEN_PATH,
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const session = yield* requireUserSession(request, yield* ServerConfig);
      const payload = yield* request.json.pipe(
        Effect.mapError(() =>
          httpError({ status: 400, code: "invalid_body", detail: "Body must be valid JSON" }),
        ),
      );
      const body = yield* Schema.decodeUnknownEffect(SeenRequest)(payload, {
        onExcessProperty: "error",
      }).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "Invalid security alerts payload",
          }),
        ),
      );
      yield* markSecurityEventsSeen({ userId: session.user.id, eventIds: body.eventIds });
      return HttpServerResponse.empty({ status: 204 }).pipe(
        HttpServerResponse.setHeader("cache-control", "no-store"),
      );
    }),
  ),
);

export const securityRoutes = Layer.mergeAll(eventsRoute, alertsRoute, seenRoute);
