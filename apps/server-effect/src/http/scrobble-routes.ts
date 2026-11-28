import { Effect, Layer, Metric, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { PluginHost } from "../plugins/host.ts";
import { BackgroundRuntime } from "../background/runtime.ts";
import { scrobbleDeliveries } from "../observability/metrics.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { deliverForUser } from "../scrobble/delivery.ts";
import {
  lastfmAuthorizeUrl,
  lastfmDisconnect,
  lastfmFinish,
  recordScrobble,
  scrobblingStatus,
  updateScrobblingSettings,
} from "../scrobble/service.ts";
import { requireCsrf, requireUser, sessionToken } from "./guards.ts";
import { limitParam, offsetParam, textParam } from "./params.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const urlOf = (request: HttpServerRequest.HttpServerRequest): URL =>
  new URL(request.url, "http://localhost");

const readJson = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.result(request.json);
    return parsed._tag === "Failure" ? null : parsed.success;
  });

const requireMutation = (request: HttpServerRequest.HttpServerRequest, config: ServerConfigShape) =>
  Effect.gen(function* () {
    const session = yield* requireUser(request, config);
    const token = sessionToken(request, config) ?? "";
    yield* requireCsrf(request, config, token);
    return session;
  });

const ScrobbleRequest = Schema.Struct({
  trackId: Schema.String,
  playedAt: Schema.String,
  durationPlayedMs: Schema.Number,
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
      const session = yield* requireMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(ScrobbleRequest)(
        yield* readJson(request),
      ).pipe(Effect.mapError(() => httpError(422, "invalid_body", "Invalid scrobble")));
      if (body.durationPlayedMs < 0) {
        return yield* Effect.fail(httpError(422, "invalid_body", "durationPlayedMs must be >= 0"));
      }
      const recorded = yield* recordScrobble({
        userId: session.user.id,
        secret: config.secret,
        trackId: body.trackId,
        playedAt: body.playedAt,
        durationPlayedMs: body.durationPlayedMs,
        source: body.source,
      });
      const plugins = yield* PluginHost;
      yield* Effect.forkDetach(
        plugins
          .emit("play.recorded", {
            playId: recorded.play.id,
            trackId: recorded.play.trackId,
            userId: session.user.id,
            playedAt: recorded.play.playedAt,
            durationPlayedMs: recorded.play.durationPlayedMs,
            source: recorded.play.source,
          })
          .pipe(Effect.timeout("2 seconds"), Effect.ignore),
      );
      if (recorded.queued > 0 && !config.scrobbleOffline) {
        const background = yield* BackgroundRuntime;
        yield* background.spawn(
          deliverForUser({ userId: session.user.id, config }).pipe(
            Effect.withSpan("scrobble.deliver"),
            Effect.tap((result) =>
              Metric.update(scrobbleDeliveries, result.delivered + result.failed),
            ),
          ),
        );
      }
      return yield* HttpServerResponse.json(recorded.play, { status: 201 });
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
      const session = yield* requireUser(request, config);
      const params = urlOf(request).searchParams;
      const sort = textParam(params, "sort") ?? "-playedAt";
      if (sort !== "playedAt" && sort !== "-playedAt") {
        return yield* Effect.fail(httpError(422, "invalid_sort", "Unknown sort value"));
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
      const status = yield* scrobblingStatus(session.user.id, config.secret);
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
      const session = yield* requireMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(SettingsUpdate)(yield* readJson(request)).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "Invalid settings")),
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

export const lastfmStartRoute = HttpRouter.add(
  "POST",
  "/api/v1/lastfm/auth/start",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireMutation(request, config);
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
      const config = yield* ServerConfig;
      const session = yield* requireMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(LastfmFinishRequest)(
        yield* readJson(request),
      ).pipe(Effect.mapError(() => httpError(422, "invalid_body", "Invalid Last.fm token")));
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
      const session = yield* requireMutation(request, config);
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
  lastfmStartRoute,
  lastfmFinishRoute,
  lastfmDisconnectRoute,
);
