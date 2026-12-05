import { createHash } from "node:crypto";
import { Result, Schema } from "effect";

export const SocialId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
);

export const IdempotencyKey = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
);

export const ROOM_QUEUE_CAPACITY = 200;

const QueueVersion = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
);

const RoomQueueEdit = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("append"), trackId: SocialId }),
  Schema.Struct({
    kind: Schema.Literal("move"),
    entryId: SocialId,
    beforeEntryId: Schema.NullOr(SocialId),
  }),
  Schema.Struct({ kind: Schema.Literal("remove"), entryId: SocialId }),
  Schema.Struct({ kind: Schema.Literal("claim"), entryId: SocialId }),
]);

export type RoomQueueEdit = typeof RoomQueueEdit.Type;

export const RoomQueueMutation = Schema.Struct({
  expectedVersion: QueueVersion,
  edit: RoomQueueEdit,
});

export type RoomQueueMutation = typeof RoomQueueMutation.Type;

export interface QueueEntry {
  readonly id: string;
  readonly track_id: string;
}

const editFields = (edit: RoomQueueEdit): ReadonlyArray<string | null> => {
  switch (edit.kind) {
    case "append":
      return [edit.kind, edit.trackId];
    case "move":
      return [edit.kind, edit.entryId, edit.beforeEntryId];
    case "remove":
    case "claim":
      return [edit.kind, edit.entryId];
  }
};

export const mutationFingerprint = (mutation: RoomQueueMutation): string =>
  createHash("sha256")
    .update(JSON.stringify([mutation.expectedVersion, ...editFields(mutation.edit)]))
    .digest("hex");

type QueueEditFailure = "room_queue_entry_invalid" | "room_queue_full";

export const applyQueueEdit = (input: {
  readonly queue: ReadonlyArray<QueueEntry>;
  readonly edit: RoomQueueEdit;
  readonly newEntryId: string;
}): Result.Result<ReadonlyArray<QueueEntry>, QueueEditFailure> => {
  const edit = input.edit;
  if (edit.kind === "append") {
    if (input.queue.length >= ROOM_QUEUE_CAPACITY) return Result.fail("room_queue_full");
    return Result.succeed([...input.queue, { id: input.newEntryId, track_id: edit.trackId }]);
  }
  const target = input.queue.find((entry) => entry.id === edit.entryId);
  if (target === undefined) return Result.fail("room_queue_entry_invalid");
  const others = input.queue.filter((entry) => entry.id !== edit.entryId);
  switch (edit.kind) {
    case "remove":
      return Result.succeed(others);
    case "claim":
      return input.queue[0]?.id === edit.entryId
        ? Result.succeed(others)
        : Result.fail("room_queue_entry_invalid");
    case "move": {
      if (edit.beforeEntryId === null) return Result.succeed([...others, target]);
      const anchor = others.findIndex((entry) => entry.id === edit.beforeEntryId);
      if (anchor === -1) return Result.fail("room_queue_entry_invalid");
      return Result.succeed([...others.slice(0, anchor), target, ...others.slice(anchor)]);
    }
  }
};
