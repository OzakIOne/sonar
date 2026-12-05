import { Query } from "@effect/ui";
import { Cache, Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { activeRoom, ActiveRoom } from "../lib/active-room.ts";
import { api } from "../lib/client.ts";
import { roomPlayback, RoomPlaybackState } from "../lib/room-playback.ts";
import { roomFailureKind } from "../lib/room-queue.ts";
import { ApiFailure, fetchFailure, trackOrMissing } from "./queries.ts";
import {
  MyRooms,
  MyTasteBlends,
  Room,
  SocialInvitation,
  TasteBlendResult,
  Track,
} from "./schemas.ts";

const hydrationConcurrency = 6;
const trackCacheCapacity = 500;
const roomPollInterval = "3 seconds";

export const roomsTag = Query.Tag("social/rooms");
export const blendsTag = Query.Tag("social/blends");

const makeTrackCache = Cache.make({
  lookup: trackOrMissing,
  capacity: trackCacheCapacity,
  timeToLive: "5 minutes",
});

type TrackCache = Effect.Success<typeof makeTrackCache>;

const hydrateTracks = (cache: TrackCache, trackIds: ReadonlyArray<string>) =>
  Effect.forEach(
    [...new Set(trackIds)],
    (trackId) =>
      Cache.get(cache, trackId).pipe(Effect.tapError(() => Cache.invalidate(cache, trackId))),
    { concurrency: hydrationConcurrency },
  ).pipe(
    Effect.map((found) => found.flatMap((track) => (Option.isSome(track) ? [track.value] : []))),
  );

export const RoomView = Schema.Struct({ room: Room, tracks: Schema.Array(Track) });
export type RoomView = typeof RoomView.Type;

export const BlendView = Schema.Struct({
  result: TasteBlendResult,
  tracks: Schema.Array(Track),
});

export class MyRoomsQuery extends Query.Service<MyRoomsQuery>()("social/MyRooms", {
  args: { viewerId: Schema.String },
  success: MyRooms,
  error: ApiFailure,
  staleTime: "0 millis",
  tags: [roomsTag],
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.social.rooms.list({ limit: 100 })),
  );
}

export class RoomQuery extends Query.Service<RoomQuery>()("social/Room", {
  args: { viewerId: Schema.String, roomId: Schema.String },
  success: RoomView,
  error: ApiFailure,
  staleTime: "0 millis",
  tags: [roomsTag],
  refetchInterval: (result) =>
    result._tag === "Success"
      ? roomPollInterval
      : Option.match(AsyncResult.error(result), {
          onNone: () => undefined,
          onSome: (failure) =>
            roomFailureKind(failure) === "transient" ? roomPollInterval : undefined,
        }),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tracks = yield* makeTrackCache;
      return Effect.fn("Rooms.fetchRoom")(function* (args: { readonly roomId: string }) {
        const room = yield* fetchFailure(() => api.social.rooms.get(args.roomId));
        const hydrated = yield* hydrateTracks(
          tracks,
          room.queue.map((entry) => entry.trackId),
        );
        return { room, tracks: hydrated };
      });
    }),
  );
}

export class RoomInvitationQuery extends Query.Service<RoomInvitationQuery>()(
  "social/RoomInvitation",
  {
    args: { viewerId: Schema.String, invitationId: Schema.String },
    success: SocialInvitation,
    error: ApiFailure,
    staleTime: "0 millis",
  },
) {
  static readonly layer = this.toLayer(({ invitationId }) =>
    fetchFailure(() => api.social.rooms.invitation(invitationId)),
  );
}

export class MyTasteBlendsQuery extends Query.Service<MyTasteBlendsQuery>()(
  "social/MyTasteBlends",
  {
    args: { viewerId: Schema.String },
    success: MyTasteBlends,
    error: ApiFailure,
    staleTime: "0 millis",
    tags: [blendsTag],
  },
) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.social.tasteBlends.list({ limit: 100 })),
  );
}

export class TasteBlendResultQuery extends Query.Service<TasteBlendResultQuery>()(
  "social/TasteBlendResult",
  {
    args: { viewerId: Schema.String, blendId: Schema.String },
    success: BlendView,
    error: ApiFailure,
    staleTime: "0 millis",
    tags: [blendsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tracks = yield* makeTrackCache;
      return Effect.fn("Blends.fetchResult")(function* (args: { readonly blendId: string }) {
        const result = yield* fetchFailure(() => api.social.tasteBlends.result(args.blendId));
        const hydrated =
          result.state === "ready" ? yield* hydrateTracks(tracks, result.trackIds) : [];
        return { result, tracks: hydrated };
      });
    }),
  );
}

export class SearchRoomTracks extends Query.Service<SearchRoomTracks>()("social/SearchTracks", {
  args: { q: Schema.String },
  success: Schema.Array(Track),
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ q }) =>
    q.trim().length < 2
      ? Effect.succeed([])
      : fetchFailure(() => api.library.search({ q: q.trim(), types: ["track"], limit: 8 })).pipe(
          Effect.map((result) => result.tracks.items),
        ),
  );
}

export class RoomPlaybackStatus extends Query.StreamService<RoomPlaybackStatus>()(
  "social/RoomPlaybackStatus",
  { success: RoomPlaybackState, idleTimeToLive: 0 },
) {
  static readonly layer = this.toLayer(roomPlayback.changes);
}

export class ActiveRoomStatus extends Query.StreamService<ActiveRoomStatus>()(
  "social/ActiveRoom",
  { success: ActiveRoom, idleTimeToLive: 0 },
) {
  static readonly layer = this.toLayer(activeRoom.changes);
}
