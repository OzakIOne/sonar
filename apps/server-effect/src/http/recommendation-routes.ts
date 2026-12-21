import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import {
  RECOMMENDATION_LIMIT_DEFAULT,
  RECOMMENDATION_LIMIT_MAX,
  RecommendationEngine,
} from "../recommendation/service.ts";
import { requireUser } from "./guards.ts";
import { httpError } from "./problem.ts";
import { requestUrl } from "./request.ts";
import { respond } from "./respond.ts";

export const recommendationRoutes = HttpRouter.add(
  "GET",
  "/api/v1/recommendations",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const raw = requestUrl(request).searchParams.get("limit");
      const limit = raw === null ? RECOMMENDATION_LIMIT_DEFAULT : Number(raw);
      if (!Number.isInteger(limit) || limit < 1 || limit > RECOMMENDATION_LIMIT_MAX) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_limit",
            detail: `limit must be an integer between 1 and ${RECOMMENDATION_LIMIT_MAX}`,
          }),
        );
      }
      const engine = yield* RecommendationEngine;
      return yield* HttpServerResponse.json(yield* engine.list({ userId: session.user.id, limit }));
    }),
  ),
);
