import { Schema } from "effect";
import {
  RoomQueueEdit as RoomQueueEditSchema,
  type RoomQueueEntry as RoomQueueEntrySchema,
} from "../effect-pages/schemas.ts";

type RoomQueueEdit = typeof RoomQueueEditSchema.Type;
type RoomQueueEntry = typeof RoomQueueEntrySchema.Type;

export const RoomFailureKind = Schema.Literals([
  "lostAccess",
  "forbidden",
  "stale",
  "keyReused",
  "full",
  "exhausted",
  "unavailable",
  "invalidEntry",
  "transient",
  "failed",
]);

export type RoomFailureKind = typeof RoomFailureKind.Type;

export const RoomIntention = Schema.Struct({
  key: Schema.String,
  expectedVersion: Schema.Number,
  edit: RoomQueueEditSchema,
});

export type RoomIntention = typeof RoomIntention.Type;

export const appendEdit = (trackId: string): RoomQueueEdit => ({ kind: "append", trackId });

export const removeEdit = (entryId: string): RoomQueueEdit => ({ kind: "remove", entryId });

export const claimEdit = (entryId: string): RoomQueueEdit => ({ kind: "claim", entryId });

export const moveEdit = (input: {
  readonly queue: ReadonlyArray<RoomQueueEntry>;
  readonly entryId: string;
  readonly direction: "up" | "down";
}): RoomQueueEdit | null => {
  const index = input.queue.findIndex((entry) => entry.entryId === input.entryId);
  if (index < 0) return null;
  if (input.direction === "up") {
    const previous = input.queue[index - 1];
    if (previous === undefined) return null;
    return { kind: "move", entryId: input.entryId, beforeEntryId: previous.entryId };
  }
  if (index >= input.queue.length - 1) return null;
  return {
    kind: "move",
    entryId: input.entryId,
    beforeEntryId: input.queue[index + 2]?.entryId ?? null,
  };
};

export const roomFailureKind = (failure: {
  readonly status: number;
  readonly code: string;
}): RoomFailureKind => {
  if (failure.status === 401 || failure.status === 404) return "lostAccess";
  if (failure.status === 403) return "forbidden";
  if (failure.code === "room_queue_stale") return "stale";
  if (failure.code === "idempotency_key_reused") return "keyReused";
  if (failure.code === "room_queue_full") return "full";
  if (failure.code === "room_queue_version_exhausted") return "exhausted";
  if (failure.code === "room_track_unavailable") return "unavailable";
  if (failure.code === "room_queue_entry_invalid") return "invalidEntry";
  if (failure.status === 0 || failure.status === 429 || failure.status >= 500) return "transient";
  return "failed";
};

export const isTransientRoomFailure = (failure: {
  readonly status: number;
  readonly code: string;
}): boolean => roomFailureKind(failure) === "transient";

export const intentionToRetry = (input: {
  readonly intention: RoomIntention;
  readonly kind: RoomFailureKind;
}): RoomIntention | null => (input.kind === "transient" ? input.intention : null);

export const firstEntryOf = (queue: ReadonlyArray<RoomQueueEntry>): RoomQueueEntry | null =>
  queue[0] ?? null;
