import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { recordPlay } from "../scrobble/record-play.ts";
import {
  lastfmAuthorizeUrl,
  lastfmDisconnect,
  lastfmFinish,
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
    yield* requireCsrf({ request, config, token });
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
      const session = yield* requireUser(request, config);
      const params = urlOf(request).searchParams;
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
      const session = yield* requireMutation(request, config);
      const body = yield* Schema.decodeUnknownEffect(SettingsUpdate)(yield* readJson(request)).pipe(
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
