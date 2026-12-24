import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import {
  RECOMMENDATION_LIMIT_DEFAULT,
  RECOMMENDATION_LIMIT_MAX,
  RecommendationEngine,
} from "../recommendation/service.ts";
import { requireReader } from "./access-guards.ts";
import { limitParam } from "./params.ts";
import { requestUrl } from "./request.ts";
import { respond } from "./respond.ts";

export const recommendationRoutes = HttpRouter.add(
  "GET",
  "/api/v1/recommendations",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const limit = yield* limitParam(requestUrl(request).searchParams, {
        fallback: RECOMMENDATION_LIMIT_DEFAULT,
        max: RECOMMENDATION_LIMIT_MAX,
      });
      const engine = yield* RecommendationEngine;
      return yield* HttpServerResponse.json(yield* engine.list({ userId: session.user.id, limit }));
    }),
  ),
);
