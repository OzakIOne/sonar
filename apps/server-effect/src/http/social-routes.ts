import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import type {
  RoomQueueConflict,
  RoomQueueRejected,
  SocialForbidden,
  SocialNotFound,
} from "../social/errors.ts";
import { IdempotencyKey, RoomQueueMutation, SocialId } from "../social/room-queue.ts";
import { SocialRooms } from "../social/rooms.ts";
import { TasteBlends } from "../social/taste-blends.ts";
import { requireCsrf, requireUser } from "./guards.ts";
import { limitParam, offsetParam } from "./params.ts";
import { httpError, type HttpError } from "./problem.ts";
import { respond } from "./respond.ts";

const SocialRecipient = Schema.Struct({
  recipientUsername: Schema.String.check(Schema.isBetweenLength(1, 64)),
});

const notFound = () => httpError({ status: 404, code: "not_found", detail: "Not found" });

const toProblem = (
  error: SocialNotFound | SocialForbidden | RoomQueueConflict | RoomQueueRejected,
): HttpError => {
  switch (error._tag) {
    case "SocialNotFound":
      return notFound();
    case "SocialForbidden":
      return httpError({
        status: 403,
        code: "forbidden",
        detail: "Only the host can claim the next entry",
      });
    case "RoomQueueConflict":
      return httpError({ status: 409, code: error.reason, detail: "Queue edit not applied" });
    case "RoomQueueRejected":
      return httpError({ status: 422, code: error.reason, detail: "Queue edit rejected" });
  }
};

const privateRoute = <E, R>(effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  respond(
    effect.pipe(
      Effect.catchDefect((defect) =>
        Effect.logError(defect).pipe(
          Effect.andThen(
            Effect.fail(
              httpError({ status: 500, code: "internal_error", detail: "Unexpected server error" }),
            ),
          ),
        ),
      ),
    ),
  ).pipe(
    Effect.map((response) =>
      HttpServerResponse.setHeader(response, "cache-control", "private, no-store"),
    ),
  );

const authenticated = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const session = yield* requireUser(request, config);
  return { request, userId: session.user.id };
});

const authenticatedMutation = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const session = yield* requireUser(request, config);
  yield* requireCsrf({ request, config, token: session.token });
  return { request, userId: session.user.id };
});

const roomIdPath = HttpRouter.schemaPathParams(Schema.Struct({ roomId: SocialId })).pipe(
  Effect.map((params) => params.roomId),
  Effect.mapError(notFound),
);

const invitationIdPath = HttpRouter.schemaPathParams(
  Schema.Struct({ invitationId: SocialId }),
).pipe(
  Effect.map((params) => params.invitationId),
  Effect.mapError(notFound),
);

const blendIdPath = HttpRouter.schemaPathParams(Schema.Struct({ blendId: SocialId })).pipe(
  Effect.map((params) => params.blendId),
  Effect.mapError(notFound),
);

const decodeBody = <S extends Schema.Decoder<unknown, never>>(
  request: HttpServerRequest.HttpServerRequest,
  schema: S,
) =>
  request.json.pipe(
    Effect.flatMap((raw) => Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" })(raw)),
    Effect.mapError(() =>
      httpError({ status: 400, code: "invalid_request", detail: "Invalid request body" }),
    ),
  );

const pageOf = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const params = new URL(request.url, "http://sonar.local").searchParams;
    return { limit: yield* limitParam(params), offset: yield* offsetParam(params) };
  });

const listRoomsRoute = HttpRouter.add(
  "GET",
  "/api/v1/rooms",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticated;
      const page = yield* pageOf(caller.request);
      const rooms = yield* SocialRooms;
      return yield* HttpServerResponse.json(yield* rooms.list({ userId: caller.userId, ...page }));
    }),
  ),
);

const createRoomRoute = HttpRouter.add(
  "POST",
  "/api/v1/rooms",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticatedMutation;
      const body = yield* decodeBody(caller.request, SocialRecipient);
      const rooms = yield* SocialRooms;
      const created = yield* rooms.create({
        hostId: caller.userId,
        recipientUsername: body.recipientUsername,
      });
      return yield* HttpServerResponse.json(created, { status: 201 });
    }),
  ),
);

const readRoomRoute = HttpRouter.add(
  "GET",
  "/api/v1/rooms/:roomId",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticated;
      const roomId = yield* roomIdPath;
      const rooms = yield* SocialRooms;
      const room = yield* rooms
        .read({ userId: caller.userId, roomId })
        .pipe(Effect.mapError(toProblem));
      return yield* HttpServerResponse.json(room);
    }),
  ),
);

const mutateRoomRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/rooms/:roomId",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticatedMutation;
      const roomId = yield* roomIdPath;
      const mutation = yield* decodeBody(caller.request, RoomQueueMutation);
      const idempotencyKey = yield* Schema.decodeUnknownEffect(IdempotencyKey)(
        caller.request.headers["idempotency-key"],
      ).pipe(
        Effect.mapError(() =>
          httpError({
            status: 400,
            code: "invalid_request",
            detail: "Idempotency-Key must be a lowercase UUIDv4",
          }),
        ),
      );
      const rooms = yield* SocialRooms;
      yield* rooms
        .mutate({ userId: caller.userId, roomId, idempotencyKey, mutation })
        .pipe(Effect.mapError(toProblem));
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const closeRoomRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/rooms/:roomId",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticatedMutation;
      const roomId = yield* roomIdPath;
      const rooms = yield* SocialRooms;
      yield* rooms.close({ userId: caller.userId, roomId }).pipe(Effect.mapError(toProblem));
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const previewRoomInvitationRoute = HttpRouter.add(
  "GET",
  "/api/v1/room-invitations/:invitationId",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticated;
      const invitationId = yield* invitationIdPath;
      const rooms = yield* SocialRooms;
      const invitation = yield* rooms
        .previewInvitation({ userId: caller.userId, invitationId })
        .pipe(Effect.mapError(toProblem));
      return yield* HttpServerResponse.json(invitation);
    }),
  ),
);

const endRoomInvitationRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/room-invitations/:invitationId",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticatedMutation;
      const invitationId = yield* invitationIdPath;
      const rooms = yield* SocialRooms;
      yield* rooms
        .endInvitation({ userId: caller.userId, invitationId })
        .pipe(Effect.mapError(toProblem));
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const acceptRoomInvitationRoute = HttpRouter.add(
  "PUT",
  "/api/v1/room-invitations/:invitationId/acceptance",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticatedMutation;
      const invitationId = yield* invitationIdPath;
      const rooms = yield* SocialRooms;
      const joined = yield* rooms
        .acceptInvitation({ userId: caller.userId, invitationId })
        .pipe(Effect.mapError(toProblem));
      return yield* HttpServerResponse.json(joined);
    }),
  ),
);

const listTasteBlendsRoute = HttpRouter.add(
  "GET",
  "/api/v1/taste-blends",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticated;
      const page = yield* pageOf(caller.request);
      const blends = yield* TasteBlends;
      return yield* HttpServerResponse.json(yield* blends.list({ userId: caller.userId, ...page }));
    }),
  ),
);

const inviteTasteBlendRoute = HttpRouter.add(
  "POST",
  "/api/v1/taste-blends",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticatedMutation;
      const body = yield* decodeBody(caller.request, SocialRecipient);
      const blends = yield* TasteBlends;
      const created = yield* blends.invite({
        inviterId: caller.userId,
        recipientUsername: body.recipientUsername,
      });
      return yield* HttpServerResponse.json(created, { status: 201 });
    }),
  ),
);

const previewTasteBlendRoute = HttpRouter.add(
  "GET",
  "/api/v1/taste-blends/:blendId",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticated;
      const blendId = yield* blendIdPath;
      const blends = yield* TasteBlends;
      const invitation = yield* blends
        .preview({ userId: caller.userId, blendId })
        .pipe(Effect.mapError(toProblem));
      return yield* HttpServerResponse.json(invitation);
    }),
  ),
);

const revokeTasteBlendRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/taste-blends/:blendId",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticatedMutation;
      const blendId = yield* blendIdPath;
      const blends = yield* TasteBlends;
      yield* blends.revoke({ userId: caller.userId, blendId }).pipe(Effect.mapError(toProblem));
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const acceptTasteBlendRoute = HttpRouter.add(
  "PUT",
  "/api/v1/taste-blends/:blendId/acceptance",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticatedMutation;
      const blendId = yield* blendIdPath;
      const blends = yield* TasteBlends;
      yield* blends.accept({ userId: caller.userId, blendId }).pipe(Effect.mapError(toProblem));
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const tasteBlendResultRoute = HttpRouter.add(
  "GET",
  "/api/v1/taste-blends/:blendId/result",
  privateRoute(
    Effect.gen(function* () {
      const caller = yield* authenticated;
      const blendId = yield* blendIdPath;
      const blends = yield* TasteBlends;
      const result = yield* blends
        .result({ userId: caller.userId, blendId })
        .pipe(Effect.mapError(toProblem));
      return yield* HttpServerResponse.json(result);
    }),
  ),
);

export const socialRoutes = Layer.mergeAll(
  listRoomsRoute,
  createRoomRoute,
  readRoomRoute,
  mutateRoomRoute,
  closeRoomRoute,
  previewRoomInvitationRoute,
  endRoomInvitationRoute,
  acceptRoomInvitationRoute,
  listTasteBlendsRoute,
  inviteTasteBlendRoute,
  previewTasteBlendRoute,
  revokeTasteBlendRoute,
  acceptTasteBlendRoute,
  tasteBlendResultRoute,
);
