import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  followArtistForAccount,
  listArtistFollows,
  listFollowedReleases,
  unfollowArtistForAccount,
} from "../acquisition/artist-follows.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { requireCsrf, requireUser } from "./guards.ts";
import { integerParam, limitParam, offsetParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const DEFAULT_WINDOW_DAYS = 90;
const MAX_WINDOW_DAYS = 365;

const artistPath = HttpRouter.schemaPathParams(Schema.Struct({ artistId: Schema.String }));

const searchOf = (request: HttpServerRequest.HttpServerRequest): URLSearchParams =>
  new URL(request.url, "http://localhost").searchParams;

const windowParam = (params: URLSearchParams, name: string) =>
  Effect.gen(function* () {
    const value = (yield* integerParam(params, name)) ?? DEFAULT_WINDOW_DAYS;
    if (value < 0 || value > MAX_WINDOW_DAYS) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_limit",
          detail: `${name} must be an integer in 0..${MAX_WINDOW_DAYS}`,
        }),
      );
    }
    return value;
  });

const followRoute = HttpRouter.add(
  "PUT",
  "/api/v1/artists/:artistId/follow",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf({ request, config, token: session.token });
      const path = yield* artistPath;
      const follow = yield* followArtistForAccount({
        config,
        userId: session.user.id,
        isOwner: session.user.role === "owner",
        artistId: path.artistId,
      });
      return yield* HttpServerResponse.json(follow);
    }),
  ),
);

const unfollowRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/artists/:artistId/follow",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf({ request, config, token: session.token });
      const path = yield* artistPath;
      yield* unfollowArtistForAccount({ userId: session.user.id, artistId: path.artistId });
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const listFollowsRoute = HttpRouter.add(
  "GET",
  "/api/v1/artist-follows",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const params = searchOf(request);
      const page = yield* listArtistFollows({
        userId: session.user.id,
        limit: yield* limitParam(params),
        offset: yield* offsetParam(params),
      });
      return yield* HttpServerResponse.json(page);
    }),
  ),
);

const followedReleasesRoute = HttpRouter.add(
  "GET",
  "/api/v1/artist-follows/releases",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const params = searchOf(request);
      const releases = yield* listFollowedReleases({
        config,
        userId: session.user.id,
        pastDays: yield* windowParam(params, "pastDays"),
        futureDays: yield* windowParam(params, "futureDays"),
      });
      return yield* HttpServerResponse.json(releases);
    }),
  ),
);

export const followRoutes = Layer.mergeAll(
  followRoute,
  unfollowRoute,
  listFollowsRoute,
  followedReleasesRoute,
);
