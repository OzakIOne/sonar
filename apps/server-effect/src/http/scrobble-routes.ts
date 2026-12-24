import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { integrationConfig } from "../auth/integration-settings.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { PluginHost } from "../plugins/host.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { deliverForUser } from "../scrobble/delivery.ts";
import { recordPlay } from "../scrobble/record-play.ts";
import {
  lastfmAuthorizeUrl,
  lastfmDisconnect,
  lastfmFinish,
  scrobblingStatus,
  updateScrobblingSettings,
} from "../scrobble/service.ts";
import { limitParam, offsetParam, textParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requireUser, requireUserSession } from "./guards.ts";
import { requireReader, requireWriter } from "./access-guards.ts";
import { readJsonOrNull, requestUrl } from "./request.ts";

const ScrobbleRequest = Schema.Struct({
  trackId: Schema.String,
  playedAt: Schema.String,
  durationPlayedMs: Schema.Int,
  source: Schema.Literals(["web", "pwa", "api"]),
});
const SettingsUpdate = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  listenbrainzToken: Schema.optional(Schema.NullOr(Schema.String)),
});
const LastfmFinishRequest = Schema.Struct({ token: Schema.String });

export const createScrobbleRoute = HttpRouter.add(
  "POST",
  "/api/v1/scrobbles",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireWriter(request, config);
      const body = yield* Schema.decodeUnknownEffect(ScrobbleRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid scrobble" }),
        ),
      );
      if (body.durationPlayedMs < 0) {
        return yield* Effect.fail(
          httpError({ status: 422, code: "invalid_body", detail: "durationPlayedMs must be >= 0" }),
        );
      }
      const play = yield* recordPlay({
        userId: session.user.id,
        config,
        trackId: body.trackId,
        playedAt: body.playedAt,
        durationPlayedMs: body.durationPlayedMs,
        source: body.source,
      });
      return yield* HttpServerResponse.json(play, { status: 201 });
    }),
  ),
);

export const listScrobblesRoute = HttpRouter.add(
  "GET",
  "/api/v1/scrobbles",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const params = requestUrl(request).searchParams;
      const sort = textParam(params, "sort") ?? "-playedAt";
      if (sort !== "playedAt" && sort !== "-playedAt") {
        return yield* Effect.fail(
          httpError({ status: 422, code: "invalid_sort", detail: "Unknown sort value" }),
        );
      }
      const result = yield* scrobbles.listPlays({
        userId: session.user.id,
        trackId: textParam(params, "trackId"),
        from: textParam(params, "from"),
        to: textParam(params, "to"),
        sort,
        limit: yield* limitParam(params),
        offset: yield* offsetParam(params),
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const scrobblingSettingsRoute = HttpRouter.add(
  "GET",
  "/api/v1/settings/scrobbling",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const status = yield* scrobblingStatus(session.user.id);
      return yield* HttpServerResponse.json(status);
    }),
  ),
);

export const updateScrobblingSettingsRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/settings/scrobbling",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUserSession(request, config);
      const body = yield* Schema.decodeUnknownEffect(SettingsUpdate)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid settings" }),
        ),
      );
      const status = yield* updateScrobblingSettings({
        userId: session.user.id,
        secret: config.secret,
        enabled: body.enabled,
        listenbrainzToken: body.listenbrainzToken,
      });
      return yield* HttpServerResponse.json(status);
    }),
  ),
);

export const retryScrobblesRoute = HttpRouter.add(
  "POST",
  "/api/v1/settings/scrobbling/retry",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUserSession(request, config);
      const { scrobblers } = yield* PluginHost;
      yield* scrobbles.resetRetrySchedule(session.user.id);
      const result = yield* deliverForUser({
        userId: session.user.id,
        config,
        scrobblers,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const lastfmStartRoute = HttpRouter.add(
  "POST",
  "/api/v1/lastfm/auth/start",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* integrationConfig();
      yield* requireUserSession(request, config);
      const result = yield* lastfmAuthorizeUrl({
        apiKey: config.lastfmApiKey,
        sharedSecret: config.lastfmSharedSecret,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const lastfmFinishRoute = HttpRouter.add(
  "POST",
  "/api/v1/lastfm/auth/finish",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* integrationConfig();
      const session = yield* requireUserSession(request, config);
      const body = yield* Schema.decodeUnknownEffect(LastfmFinishRequest)(
        yield* readJsonOrNull(request),
      ).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid Last.fm token" }),
        ),
      );
      const status = yield* lastfmFinish({
        userId: session.user.id,
        secret: config.secret,
        apiKey: config.lastfmApiKey,
        sharedSecret: config.lastfmSharedSecret,
        token: body.token,
      });
      return yield* HttpServerResponse.json(status);
    }),
  ),
);

export const lastfmDisconnectRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/lastfm/connection",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUserSession(request, config);
      yield* lastfmDisconnect(session.user.id);
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

export const scrobbleRoutes = Layer.mergeAll(
  createScrobbleRoute,
  listScrobblesRoute,
  scrobblingSettingsRoute,
  updateScrobblingSettingsRoute,
  retryScrobblesRoute,
  lastfmStartRoute,
  lastfmFinishRoute,
  lastfmDisconnectRoute,
);
