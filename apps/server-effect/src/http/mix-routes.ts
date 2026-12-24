import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { getWeeklyMix } from "../library/weekly-mix.ts";
import { requireReader } from "./access-guards.ts";
import { respond } from "./respond.ts";

export const mixRoutes = HttpRouter.add(
  "GET",
  "/api/v1/mixes/weekly",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      return yield* HttpServerResponse.json(yield* getWeeklyMix(session.user.id));
    }),
  ),
);
