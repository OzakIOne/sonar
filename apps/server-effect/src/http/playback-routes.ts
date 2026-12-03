import { Effect, Layer, Schema, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import {
  authenticatePlaybackPlayer,
  confirmPlaybackHandoff,
  createPlaybackOffer,
  getPlaybackHandoff,
  isUuid,
  listPlaybackOffers,
  registerPlaybackPlayer,
  requestPlaybackHandoff,
  sendPlaybackRemoteCommand,
  subscribePlaybackEvents,
} from "../repositories/playback-handoff.ts";
import { requireCsrf, requireUser } from "./guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";

const PLAYER_PROOF_HEADER = "x-sonar-playback-player";

const RegisterPlayerBody = Schema.Struct({
  name: Schema.String,
});

const RequestHandoffBody = Schema.Struct({
  controlVersion: Schema.Number,
});

const SnapshotBody = Schema.Struct({
  trackIds: Schema.Array(Schema.String),
  currentIndex: Schema.Number,
  positionMs: Schema.Number,
  wasPlaying: Schema.Boolean,
});

const ConfirmHandoffBody = Schema.Struct({
  requestId: Schema.String,
  controlVersion: Schema.Number,
  snapshot: SnapshotBody,
});

const RemoteCommandBody = Schema.Struct({
  action: Schema.Literals(["play", "pause", "next", "previous", "seek"]),
  positionMs: Schema.optional(Schema.Number),
});

const offerIdPath = HttpRouter.schemaPathParams(Schema.Struct({ offerId: Schema.String }));

const parseJsonBody = (request: HttpServerRequest.HttpServerRequest) =>
  request.json.pipe(Effect.mapError(() => httpError(400, "invalid_json", "Invalid JSON body")));

const parseUrl = (request: HttpServerRequest.HttpServerRequest): URL =>
  new URL(request.url, "http://sonar.local");

const parseIntQueryParam = (
  value: string | null,
  fallback: number,
  min: number,
  max: number,
  label: string,
) => {
  if (value === null || value === "") return Effect.succeed(fallback);
  if (!/^\d+$/.test(value)) {
    return Effect.fail(httpError(422, "invalid_query", `${label} must be an integer`));
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return Effect.fail(
      httpError(422, "invalid_query", `${label} must be between ${min} and ${max}`),
    );
  }
  return Effect.succeed(parsed);
};

const registerPlayerRoute = HttpRouter.add(
  "POST",
  "/api/v1/playback/players",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf(request, config, session.token);
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(RegisterPlayerBody)(raw).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "Invalid player registration body")),
      );
      const registered = yield* registerPlaybackPlayer({
        userId: session.user.id,
        sessionId: session.session.session_id,
        name: body.name,
      });
      return yield* HttpServerResponse.json(registered, {
        status: 201,
        headers: { "cache-control": "private, no-store" },
      });
    }),
  ),
);

const listOffersRoute = HttpRouter.add(
  "GET",
  "/api/v1/playback/offers",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const player = yield* authenticatePlaybackPlayer({
        userId: session.user.id,
        sessionId: session.session.session_id,
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const url = parseUrl(request);
      const limit = yield* parseIntQueryParam(url.searchParams.get("limit"), 50, 1, 100, "limit");
      const offset = yield* parseIntQueryParam(
        url.searchParams.get("offset"),
        0,
        0,
        1_000_000,
        "offset",
      );
      const result = yield* listPlaybackOffers({
        userId: session.user.id,
        callerPlayerId: player.id,
        limit,
        offset,
      });
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

const createOfferRoute = HttpRouter.add(
  "POST",
  "/api/v1/playback/offers",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf(request, config, session.token);
      const player = yield* authenticatePlaybackPlayer({
        userId: session.user.id,
        sessionId: session.session.session_id,
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const result = yield* createPlaybackOffer({
        userId: session.user.id,
        player,
      });
      return yield* HttpServerResponse.json(result.offer, {
        status: result.created ? 201 : 200,
      });
    }),
  ),
);

const getOfferRoute = HttpRouter.add(
  "GET",
  "/api/v1/playback/offers/:offerId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const player = yield* authenticatePlaybackPlayer({
        userId: session.user.id,
        sessionId: session.session.session_id,
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const { offerId } = yield* offerIdPath;
      const handoff = yield* getPlaybackHandoff({
        userId: session.user.id,
        callerPlayerId: player.id,
        offerId,
      });
      return yield* HttpServerResponse.json(handoff);
    }),
  ),
);

const requestHandoffRoute = HttpRouter.add(
  "POST",
  "/api/v1/playback/offers/:offerId/request",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf(request, config, session.token);
      const player = yield* authenticatePlaybackPlayer({
        userId: session.user.id,
        sessionId: session.session.session_id,
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const { offerId } = yield* offerIdPath;
      if (!isUuid(offerId)) {
        return yield* Effect.fail(
          httpError(400, "invalid_offer_id", "offerId must be a valid UUID"),
        );
      }
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(RequestHandoffBody)(raw).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "Invalid handoff request body")),
      );
      if (!Number.isInteger(body.controlVersion) || body.controlVersion < 1) {
        return yield* Effect.fail(
          httpError(422, "invalid_body", "controlVersion must be a positive integer"),
        );
      }
      const handoff = yield* requestPlaybackHandoff({
        userId: session.user.id,
        caller: player,
        offerId,
        controlVersion: body.controlVersion,
      });
      return yield* HttpServerResponse.json(handoff);
    }),
  ),
);

const confirmHandoffRoute = HttpRouter.add(
  "PUT",
  "/api/v1/playback/offers/:offerId/confirmation",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf(request, config, session.token);
      const player = yield* authenticatePlaybackPlayer({
        userId: session.user.id,
        sessionId: session.session.session_id,
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const { offerId } = yield* offerIdPath;
      if (!isUuid(offerId)) {
        return yield* Effect.fail(
          httpError(400, "invalid_offer_id", "offerId must be a valid UUID"),
        );
      }
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(ConfirmHandoffBody)(raw).pipe(
        Effect.mapError(() =>
          httpError(422, "invalid_playback_snapshot", "Invalid handoff confirmation body"),
        ),
      );
      if (
        !isUuid(body.requestId) ||
        !Number.isInteger(body.controlVersion) ||
        body.controlVersion < 1
      ) {
        return yield* Effect.fail(
          httpError(422, "invalid_body", "requestId and controlVersion must be valid"),
        );
      }
      const granted = yield* confirmPlaybackHandoff({
        userId: session.user.id,
        caller: player,
        offerId,
        requestId: body.requestId,
        controlVersion: body.controlVersion,
        snapshot: body.snapshot,
      });
      return yield* HttpServerResponse.json(granted);
    }),
  ),
);

const remoteCommandRoute = HttpRouter.add(
  "POST",
  "/api/v1/playback/offers/:offerId/command",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      yield* requireCsrf(request, config, session.token);
      const player = yield* authenticatePlaybackPlayer({
        userId: session.user.id,
        sessionId: session.session.session_id,
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const { offerId } = yield* offerIdPath;
      if (!isUuid(offerId)) {
        return yield* Effect.fail(
          httpError(400, "invalid_offer_id", "offerId must be a valid UUID"),
        );
      }
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(RemoteCommandBody)(raw).pipe(
        Effect.mapError(() => httpError(422, "invalid_body", "Invalid remote command body")),
      );
      const ack = yield* sendPlaybackRemoteCommand({
        userId: session.user.id,
        caller: player,
        offerId,
        action: body.action,
        ...(body.positionMs === undefined ? {} : { positionMs: body.positionMs }),
      });
      return yield* HttpServerResponse.json(ack, { status: 202 });
    }),
  ),
);

const streamEventsRoute = HttpRouter.add(
  "GET",
  "/api/v1/playback/events",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireUser(request, config);
      const url = parseUrl(request);
      const proof =
        request.headers[PLAYER_PROOF_HEADER] ?? url.searchParams.get("proof") ?? undefined;
      const player = yield* authenticatePlaybackPlayer({
        userId: session.user.id,
        sessionId: session.session.session_id,
        proof,
      });
      const encoder = new TextEncoder();
      const bodyStream = Stream.fromReadableStream({
        evaluate: () => {
          let unsubscribe: (() => void) | null = null;
          let heartbeat: ReturnType<typeof setInterval> | null = null;
          return new ReadableStream<Uint8Array>({
            start: (controller) => {
              controller.enqueue(encoder.encode(": connected\n\n"));
              unsubscribe = subscribePlaybackEvents(session.user.id, player.id, (event) => {
                try {
                  controller.enqueue(
                    encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
                  );
                } catch {
                  // Stream already closed by client
                }
              });
              heartbeat = setInterval(() => {
                try {
                  controller.enqueue(encoder.encode(": ping\n\n"));
                } catch {
                  if (heartbeat !== null) clearInterval(heartbeat);
                }
              }, 25_000);
            },
            cancel: () => {
              if (unsubscribe !== null) unsubscribe();
              if (heartbeat !== null) clearInterval(heartbeat);
            },
          });
        },
        onError: (cause) => ({ _tag: "SseStreamError" as const, cause }),
      });
      return HttpServerResponse.stream(bodyStream, {
        status: 200,
        contentType: "text/event-stream; charset=utf-8",
        headers: {
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        },
      });
    }),
  ),
);

export const playbackRoutes = Layer.mergeAll(
  registerPlayerRoute,
  listOffersRoute,
  createOfferRoute,
  getOfferRoute,
  requestHandoffRoute,
  confirmHandoffRoute,
  remoteCommandRoute,
  streamEventsRoute,
);
