import { Schema } from "effect";
import * as Stream from "effect/Stream";
import { apiFailure } from "../effect-pages/queries.ts";
import type { Room } from "../effect-pages/schemas.ts";
import { api } from "./client.ts";
import { leaveRoomPlayback, playRoomTrack } from "./player.ts";
import {
  claimEdit,
  firstEntryOf,
  intentionToRetry,
  roomFailureKind,
  type RoomFailureKind,
  type RoomIntention,
} from "./room-queue.ts";
import { makeState } from "./state.ts";

export const RoomPlaybackPhase = Schema.Literals([
  "idle",
  "claiming",
  "playing",
  "empty",
  "conflict",
  "lost",
  "failed",
]);

export const RoomPlaybackState = Schema.Struct({
  roomId: Schema.NullOr(Schema.String),
  phase: RoomPlaybackPhase,
  trackTitle: Schema.NullOr(Schema.String),
});

export type RoomPlaybackState = typeof RoomPlaybackState.Type;

const idle: RoomPlaybackState = { roomId: null, phase: "idle", trackTitle: null };
const state = makeState<RoomPlaybackState>(idle);
const maxClaimAttempts = 3;
const maxSameKeyRetries = 2;

let generation = 0;
let claiming = false;

type RoomRead =
  | { readonly ok: true; readonly room: typeof Room.Type }
  | { readonly ok: false; readonly kind: RoomFailureKind };

const readRoom = async (roomId: string): Promise<RoomRead> => {
  try {
    return { ok: true, room: await api.social.rooms.get(roomId) };
  } catch (error) {
    return { ok: false, kind: roomFailureKind(apiFailure(error)) };
  }
};

const mutateRoomQueue = async (input: {
  readonly roomId: string;
  readonly intention: RoomIntention;
}): Promise<RoomFailureKind | null> => {
  try {
    await api.social.rooms.mutateQueue({
      roomId: input.roomId,
      idempotencyKey: input.intention.key,
      body: { expectedVersion: input.intention.expectedVersion, edit: input.intention.edit },
    });
    return null;
  } catch (error) {
    return roomFailureKind(apiFailure(error));
  }
};

const settle = (token: number, next: RoomPlaybackState): void => {
  if (token === generation) state.set(next);
};

const sendClaim = async (input: {
  readonly roomId: string;
  readonly intention: RoomIntention;
}): Promise<RoomFailureKind | null> => {
  for (let attempt = 0; ; attempt += 1) {
    const kind = await mutateRoomQueue(input);
    if (kind === null) return null;
    const retry = intentionToRetry({ intention: input.intention, kind });
    if (retry === null || attempt >= maxSameKeyRetries) return kind;
  }
};

const terminalPhase = (kind: RoomFailureKind): "lost" | "failed" | null => {
  if (kind === "lostAccess") return "lost";
  if (kind === "stale" || kind === "invalidEntry") return null;
  return "failed";
};

const claimNext = async (roomId: string, token: number): Promise<void> => {
  for (let attempt = 0; attempt < maxClaimAttempts; attempt += 1) {
    const room = await readRoom(roomId);
    if (token !== generation) return;
    if (!room.ok) {
      settle(token, {
        roomId,
        phase: room.kind === "lostAccess" ? "lost" : "failed",
        trackTitle: null,
      });
      return;
    }
    const first = firstEntryOf(room.room.queue);
    if (first === null) {
      settle(token, { roomId, phase: "empty", trackTitle: null });
      return;
    }
    const failure = await sendClaim({
      roomId,
      intention: {
        key: crypto.randomUUID(),
        expectedVersion: room.room.queueVersion,
        edit: claimEdit(first.entryId),
      },
    });
    if (token !== generation) return;
    if (failure !== null) {
      const phase = terminalPhase(failure);
      if (phase === null) continue;
      settle(token, { roomId, phase, trackTitle: null });
      return;
    }
    const track = await api.library.track(first.trackId).catch(() => null);
    if (token !== generation) return;
    if (track === null) continue;
    playRoomTrack({
      track,
      onEnded: () => {
        void advanceRoom(roomId, token);
      },
      onLeft: () => {
        if (token !== generation) return;
        generation += 1;
        state.set(idle);
      },
    });
    settle(token, { roomId, phase: "playing", trackTitle: track.title });
    return;
  }
  settle(token, { roomId, phase: "conflict", trackTitle: null });
};

const advanceRoom = async (roomId: string, token: number): Promise<void> => {
  if (claiming || token !== generation) return;
  claiming = true;
  settle(token, { ...state.get(), phase: "claiming" });
  await claimNext(roomId, token).finally(() => {
    claiming = false;
  });
};

export const startRoomPlayback = (roomId: string): void => {
  const current = state.get();
  if (current.roomId === roomId && (current.phase === "claiming" || current.phase === "playing")) {
    return;
  }
  generation += 1;
  claiming = false;
  state.set({ roomId, phase: "claiming", trackTitle: null });
  void advanceRoom(roomId, generation);
};

export const stopRoomPlayback = (): void => {
  generation += 1;
  claiming = false;
  state.set(idle);
  leaveRoomPlayback();
};

export const forgetRoomPlayback = (roomId: string): void => {
  if (state.get().roomId === roomId) stopRoomPlayback();
};

export const audibleRoomOf = (playback: RoomPlaybackState): string | null =>
  playback.phase === "playing" || playback.phase === "claiming" ? playback.roomId : null;

export const roomPlayback = {
  current: state.get,
  changes: (): Stream.Stream<RoomPlaybackState> => state.changes(),
};
