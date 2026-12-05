import { Schema } from "effect";

export class SocialNotFound extends Schema.TaggedError<SocialNotFound>()("SocialNotFound", {}) {}

export class SocialForbidden extends Schema.TaggedError<SocialForbidden>()("SocialForbidden", {}) {}

export class RoomQueueConflict extends Schema.TaggedError<RoomQueueConflict>()(
  "RoomQueueConflict",
  {
    reason: Schema.Literals([
      "idempotency_key_reused",
      "room_queue_stale",
      "room_queue_full",
      "room_queue_version_exhausted",
    ]),
  },
) {}

export class RoomQueueRejected extends Schema.TaggedError<RoomQueueRejected>()(
  "RoomQueueRejected",
  {
    reason: Schema.Literals(["room_track_unavailable", "room_queue_entry_invalid"]),
  },
) {}
