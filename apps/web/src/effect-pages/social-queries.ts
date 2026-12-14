import { Effect, Option, Schema } from "effect";
import { Query } from "sigil/query";
import { api } from "../lib/client.ts";
import { type ApiFailure, fetchFailure, sonarKeys, trackOrMissing } from "./queries.ts";
import {
  MyRooms,
  MyTasteBlends,
  Room,
  SocialInvitation,
  TasteBlendResult,
  Track,
} from "./schemas.ts";

const hydrationConcurrency = 6;

const hydrateTracks = (
  trackIds: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<typeof Track.Type>, ApiFailure> =>
  Effect.forEach([...new Set(trackIds)], (trackId) => trackOrMissing(trackId), {
    concurrency: hydrationConcurrency,
  }).pipe(
    Effect.map((found) => found.flatMap((track) => (Option.isSome(track) ? [track.value] : []))),
  );

export const RoomView = Schema.Struct({ room: Room, tracks: Schema.Array(Track) });
export type RoomView = typeof RoomView.Type;

export const BlendView = Schema.Struct({
  result: TasteBlendResult,
  tracks: Schema.Array(Track),
});
export type BlendView = typeof BlendView.Type;

export const MyRoomsQuery = Query.make({
  name: "social/MyRooms",
  arg: Schema.Struct({ viewerId: Schema.String }),
  lookup: () => fetchFailure(() => api.social.rooms.list({ limit: 100 })),
  keys: () => [sonarKeys("rooms")],
  staleTime: 0,
});

export const RoomQuery = Query.make({
  name: "social/Room",
  arg: Schema.Struct({ viewerId: Schema.String, roomId: Schema.String }),
  lookup: ({ roomId }) =>
    Effect.gen(function* () {
      const room = yield* fetchFailure(() => api.social.rooms.get(roomId));
      const hydrated = yield* hydrateTracks(room.queue.map((entry) => entry.trackId));
      return { room, tracks: hydrated };
    }),
  keys: () => [sonarKeys("rooms")],
  staleTime: 0,
});

export const RoomInvitationQuery = Query.make({
  name: "social/RoomInvitation",
  arg: Schema.Struct({ viewerId: Schema.String, invitationId: Schema.String }),
  lookup: ({ invitationId }) => fetchFailure(() => api.social.rooms.invitation(invitationId)),
  keys: () => [sonarKeys("rooms")],
  staleTime: 0,
});

export const MyTasteBlendsQuery = Query.make({
  name: "social/MyTasteBlends",
  arg: Schema.Struct({ viewerId: Schema.String }),
  lookup: () => fetchFailure(() => api.social.tasteBlends.list({ limit: 100 })),
  keys: () => [sonarKeys("blends")],
  staleTime: 0,
});

export const TasteBlendResultQuery = Query.make({
  name: "social/TasteBlendResult",
  arg: Schema.Struct({ viewerId: Schema.String, blendId: Schema.String }),
  lookup: ({ blendId }) =>
    Effect.gen(function* () {
      const result = yield* fetchFailure(() => api.social.tasteBlends.result(blendId));
      const hydrated = result.state === "ready" ? yield* hydrateTracks(result.trackIds) : [];
      return { result, tracks: hydrated };
    }),
  keys: () => [sonarKeys("blends")],
  staleTime: 0,
});

export const SearchRoomTracksQuery = Query.make({
  name: "social/SearchTracks",
  arg: Schema.Struct({ q: Schema.String }),
  lookup: ({ q }) =>
    q.trim().length < 2
      ? Effect.succeed([])
      : fetchFailure(() => api.library.search({ q: q.trim(), types: ["track"], limit: 8 })).pipe(
          Effect.map((result) => result.tracks.items),
        ),
  staleTime: 30_000,
});

export { MyRooms, MyTasteBlends, Room, SocialInvitation, TasteBlendResult };
