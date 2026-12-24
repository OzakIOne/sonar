import { Cause, Effect, Layer, Queue, Schedule, Schema, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { playbackSessionId } from "../auth/credential.ts";
import { ServerConfig } from "../auth/server-config.ts";
import { subscribePlaybackEvents } from "../playback/hub.ts";
import { registerOwnedPlaybackPlayer } from "../playback/register-player.ts";
import { isUuid } from "../playback/types.ts";
import {
  authenticatePlaybackPlayer,
  confirmPlaybackHandoff,
  createPlaybackOffer,
  getPlaybackHandoff,
  listPlaybackOffers,
  requestPlaybackHandoff,
  sendPlaybackRemoteCommand,
} from "../repositories/playback-handoff.ts";
import {
  listConnectedPlaybackPlayers,
  reportPlaybackPresence,
  startPlaybackTransfer,
} from "../repositories/playback-transfer.ts";
import { credentialOwner, requireFullRead, requireFullWrite } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { respond } from "./respond.ts";
import { requestUrl } from "./request.ts";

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

const ConfirmHandoffEnvelope = Schema.Struct({
  requestId: Schema.String,
  controlVersion: Schema.Number,
  snapshot: Schema.Unknown,
});

const PresenceBody = Schema.Struct({
  trackId: Schema.NullOr(Schema.String),
  playing: Schema.Boolean,
});

const StartTransferBody = Schema.Struct({
  sourcePlayerId: Schema.String,
  destinationPlayerId: Schema.String,
});

const RemoteCommandBody = Schema.Struct({
  action: Schema.Literals(["play", "pause", "next", "previous", "seek"]),
  positionMs: Schema.optional(Schema.NullOr(Schema.Number)),
});

const offerIdPath = HttpRouter.schemaPathParams(Schema.Struct({ offerId: Schema.String }));

const parseJsonBody = (request: HttpServerRequest.HttpServerRequest) =>
  request.json.pipe(
    Effect.mapError(() =>
      httpError({ status: 400, code: "invalid_json", detail: "Invalid JSON body" }),
    ),
  );

const parseIntQueryParam = (input: {
  readonly value: string | null;
  readonly fallback: number;
  readonly min: number;
  readonly max: number;
  readonly label: string;
  readonly code: string;
}) => {
  const value = input.value;
  if (value === null || value === "") return Effect.succeed(input.fallback);
  if (!/^\d+$/.test(value)) {
    return Effect.fail(
      httpError({ status: 422, code: input.code, detail: `${input.label} must be an integer` }),
    );
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < input.min || parsed > input.max) {
    return Effect.fail(
      httpError({
        status: 422,
        code: input.code,
        detail: `${input.label} must be between ${input.min} and ${input.max}`,
      }),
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
      const owner = yield* requireFullWrite(request, config).pipe(Effect.map(credentialOwner));
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(RegisterPlayerBody)(raw).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "Invalid player registration body",
          }),
        ),
      );
      const registered = yield* registerOwnedPlaybackPlayer({ owner, name: body.name });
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
      const owner = yield* requireFullRead(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const url = requestUrl(request);
      const limit = yield* parseIntQueryParam({
        value: url.searchParams.get("limit"),
        fallback: 50,
        min: 1,
        max: 200,
        label: "limit",
        code: "invalid_limit",
      });
      const offset = yield* parseIntQueryParam({
        value: url.searchParams.get("offset"),
        fallback: 0,
        min: 0,
        max: 1_000_000,
        label: "offset",
        code: "invalid_offset",
      });
      const result = yield* listPlaybackOffers({
        userId: owner.userId,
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
      const owner = yield* requireFullWrite(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const result = yield* createPlaybackOffer({
        userId: owner.userId,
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
      const owner = yield* requireFullRead(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const { offerId } = yield* offerIdPath;
      const handoff = yield* getPlaybackHandoff({
        userId: owner.userId,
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
      const owner = yield* requireFullWrite(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const { offerId } = yield* offerIdPath;
      if (!isUuid(offerId)) {
        return yield* Effect.fail(
          httpError({
            status: 400,
            code: "invalid_offer_id",
            detail: "offerId must be a valid UUID",
          }),
        );
      }
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(RequestHandoffBody)(raw).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid handoff request body" }),
        ),
      );
      if (!Number.isSafeInteger(body.controlVersion) || body.controlVersion < 1) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "controlVersion must be a positive integer",
          }),
        );
      }
      const handoff = yield* requestPlaybackHandoff({
        userId: owner.userId,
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
      const owner = yield* requireFullWrite(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const { offerId } = yield* offerIdPath;
      if (!isUuid(offerId)) {
        return yield* Effect.fail(
          httpError({
            status: 400,
            code: "invalid_offer_id",
            detail: "offerId must be a valid UUID",
          }),
        );
      }
      const raw = yield* parseJsonBody(request);
      const envelope = yield* Schema.decodeUnknownEffect(ConfirmHandoffEnvelope)(raw).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "Invalid handoff confirmation body",
          }),
        ),
      );
      if (
        !isUuid(envelope.requestId) ||
        !Number.isSafeInteger(envelope.controlVersion) ||
        envelope.controlVersion < 1
      ) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "requestId and controlVersion must be valid",
          }),
        );
      }
      const snapshot = yield* Schema.decodeUnknownEffect(SnapshotBody)(envelope.snapshot).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_playback_snapshot",
            detail: "Invalid playback snapshot payload",
          }),
        ),
      );
      const granted = yield* confirmPlaybackHandoff({
        userId: owner.userId,
        caller: player,
        offerId,
        requestId: envelope.requestId,
        controlVersion: envelope.controlVersion,
        snapshot,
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
      const owner = yield* requireFullWrite(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const { offerId } = yield* offerIdPath;
      if (!isUuid(offerId)) {
        return yield* Effect.fail(
          httpError({
            status: 400,
            code: "invalid_offer_id",
            detail: "offerId must be a valid UUID",
          }),
        );
      }
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(RemoteCommandBody)(raw).pipe(
        Effect.mapError(() =>
          httpError({ status: 422, code: "invalid_body", detail: "Invalid remote command body" }),
        ),
      );
      const positionMs =
        body.positionMs === undefined || body.positionMs === null ? undefined : body.positionMs;
      const ack = yield* sendPlaybackRemoteCommand({
        userId: owner.userId,
        caller: player,
        offerId,
        action: body.action,
        ...(positionMs === undefined ? {} : { positionMs }),
      });
      return yield* HttpServerResponse.json(ack, { status: 202 });
    }),
  ),
);

const listPlayersRoute = HttpRouter.add(
  "GET",
  "/api/v1/playback/players",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const owner = yield* requireFullRead(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const items = yield* listConnectedPlaybackPlayers({
        userId: owner.userId,
        exceptPlayerId: player.id,
      });
      return yield* HttpServerResponse.json({ items });
    }),
  ),
);

const updatePresenceRoute = HttpRouter.add(
  "PUT",
  "/api/v1/playback/presence",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const owner = yield* requireFullWrite(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(PresenceBody)(raw).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "Invalid playback presence body",
          }),
        ),
      );
      yield* reportPlaybackPresence({
        userId: owner.userId,
        playerId: player.id,
        trackId: body.trackId,
        playing: body.playing,
      });
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const startTransferRoute = HttpRouter.add(
  "POST",
  "/api/v1/playback/transfers",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const owner = yield* requireFullWrite(request, config).pipe(Effect.map(credentialOwner));
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof: request.headers[PLAYER_PROOF_HEADER],
      });
      const raw = yield* parseJsonBody(request);
      const body = yield* Schema.decodeUnknownEffect(StartTransferBody)(raw).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "Invalid playback transfer body",
          }),
        ),
      );
      const transfer = yield* startPlaybackTransfer({
        userId: owner.userId,
        caller: player,
        sourcePlayerId: body.sourcePlayerId,
        destinationPlayerId: body.destinationPlayerId,
      });
      return yield* HttpServerResponse.json(transfer);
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
      const owner = yield* requireFullRead(request, config).pipe(Effect.map(credentialOwner));
      const proof = request.headers[PLAYER_PROOF_HEADER];
      const player = yield* authenticatePlaybackPlayer({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        proof,
      });
      const encoder = new TextEncoder();
      const queue = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      Queue.offerUnsafe(queue, encoder.encode(": connected\n\n"));
      const unsubscribe = subscribePlaybackEvents({
        userId: owner.userId,
        sessionId: playbackSessionId(owner),
        playerId: player.id,
        name: player.name,
        send: (event) => {
          Queue.offerUnsafe(
            queue,
            encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
          );
        },
        close: () => {
          Queue.endUnsafe(queue);
        },
      });
      const events = Stream.fromQueue(queue).pipe(Stream.ensuring(Effect.sync(unsubscribe)));
      const heartbeats = Stream.fromSchedule(Schedule.spaced("25 seconds")).pipe(
        Stream.map(() => encoder.encode(": ping\n\n")),
      );
      const bodyStream = Stream.merge(events, heartbeats, { haltStrategy: "left" });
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
  listPlayersRoute,
  updatePresenceRoute,
  startTransferRoute,
  streamEventsRoute,
);
