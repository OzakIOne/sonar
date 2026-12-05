import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";

const RoomAccessRowSchema = Schema.Struct({
  room_id: Schema.String,
  host_id: Schema.String,
  queue_version: Schema.Number,
  room_created_at: Schema.String,
  closed_at: Schema.NullOr(Schema.String),
  invitation_id: Schema.String,
  recipient_id: Schema.NullOr(Schema.String),
  expires_at: Schema.String,
  accepted_at: Schema.NullOr(Schema.String),
  ended_at: Schema.NullOr(Schema.String),
});

export type RoomAccessRow = typeof RoomAccessRowSchema.Type;

const QueueEntryRowSchema = Schema.Struct({
  id: Schema.String,
  track_id: Schema.String,
});

export type QueueEntryRow = typeof QueueEntryRowSchema.Type;

const EditKeyRowSchema = Schema.Struct({
  request_hash: Schema.String,
  response_status: Schema.Number,
});

const selectRoomAccess = `
  SELECT r.id AS room_id, r.host_id, r.queue_version, r.created_at AS room_created_at,
         r.closed_at, i.id AS invitation_id, i.recipient_id, i.expires_at, i.accepted_at,
         i.ended_at
  FROM social_rooms r
  JOIN social_room_invitations i ON i.room_id = r.id`;

export const insertRoom = Effect.fn("SocialRoomsRepository.insertRoom")(function* (input: {
  readonly roomId: string;
  readonly hostId: string;
  readonly invitationId: string;
  readonly recipientId: string | null;
  readonly createdAt: string;
  readonly expiresAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO social_rooms (id, host_id, queue_version, created_at, closed_at)
    VALUES (${input.roomId}, ${input.hostId}, 1, ${input.createdAt}, NULL)`;
  yield* sql`
    INSERT INTO social_room_invitations
      (id, room_id, recipient_id, expires_at, created_at, accepted_at, ended_at)
    VALUES (${input.invitationId}, ${input.roomId}, ${input.recipientId}, ${input.expiresAt},
            ${input.createdAt}, NULL, NULL)`;
});

export const findRoomAccessByRoom = Effect.fn("SocialRoomsRepository.findRoomAccessByRoom")(
  function* (roomId: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`${sql.literal(selectRoomAccess)} WHERE r.id = ${roomId}`;
    return yield* decodeRowOption(RoomAccessRowSchema, rows[0]);
  },
);

export const findRoomAccessByInvitation = Effect.fn(
  "SocialRoomsRepository.findRoomAccessByInvitation",
)(function* (invitationId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`${sql.literal(selectRoomAccess)} WHERE i.id = ${invitationId}`;
  return yield* decodeRowOption(RoomAccessRowSchema, rows[0]);
});

export const listRoomAccessFor = Effect.fn("SocialRoomsRepository.listRoomAccessFor")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`${sql.literal(selectRoomAccess)}
    WHERE r.closed_at IS NULL
      AND (r.host_id = ${userId} OR (i.recipient_id = ${userId} AND i.ended_at IS NULL))`;
  return yield* decodeRows(RoomAccessRowSchema, rows);
});

export const listQueue = Effect.fn("SocialRoomsRepository.listQueue")(function* (roomId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id, track_id FROM social_room_queue_entries
    WHERE room_id = ${roomId}
    ORDER BY position`;
  return yield* decodeRows(QueueEntryRowSchema, rows);
});

export const replaceQueue = Effect.fn("SocialRoomsRepository.replaceQueue")(function* (input: {
  readonly roomId: string;
  readonly entries: ReadonlyArray<QueueEntryRow>;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM social_room_queue_entries WHERE room_id = ${input.roomId}`;
  for (const [position, entry] of input.entries.entries()) {
    yield* sql`
      INSERT INTO social_room_queue_entries (id, room_id, track_id, position)
      VALUES (${entry.id}, ${input.roomId}, ${entry.track_id}, ${position})`;
  }
});

export const advanceQueueVersion = Effect.fn("SocialRoomsRepository.advanceQueueVersion")(
  function* (input: { readonly roomId: string; readonly expectedVersion: number }) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly queue_version: number }>`
      UPDATE social_rooms
      SET queue_version = queue_version + 1
      WHERE id = ${input.roomId}
        AND queue_version = ${input.expectedVersion}
        AND closed_at IS NULL
      RETURNING queue_version`;
    return rows.length === 1;
  },
);

export const isTrackAvailable = Effect.fn("SocialRepository.isTrackAvailable")(function* (
  trackId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly id: string }>`
    SELECT id FROM tracks WHERE id = ${trackId} AND missing = 0 LIMIT 1`;
  return rows.length === 1;
});

export const findEditKey = Effect.fn("SocialRoomsRepository.findEditKey")(function* (input: {
  readonly roomId: string;
  readonly userId: string;
  readonly key: string;
  readonly notBefore: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT request_hash, response_status FROM social_room_edit_keys
    WHERE room_id = ${input.roomId}
      AND user_id = ${input.userId}
      AND idempotency_key = ${input.key}
      AND created_at >= ${input.notBefore}`;
  return yield* decodeRowOption(EditKeyRowSchema, rows[0]);
});

export const recordEditKey = Effect.fn("SocialRoomsRepository.recordEditKey")(function* (input: {
  readonly roomId: string;
  readonly userId: string;
  readonly key: string;
  readonly requestHash: string;
  readonly responseStatus: number;
  readonly createdAt: string;
  readonly expiredBefore: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    DELETE FROM social_room_edit_keys
    WHERE room_id = ${input.roomId} AND created_at < ${input.expiredBefore}`;
  yield* sql`
    INSERT OR REPLACE INTO social_room_edit_keys
      (room_id, user_id, idempotency_key, request_hash, response_status, created_at)
    VALUES (${input.roomId}, ${input.userId}, ${input.key}, ${input.requestHash},
            ${input.responseStatus}, ${input.createdAt})`;
});

export const acceptInvitation = Effect.fn("SocialRoomsRepository.acceptInvitation")(
  function* (input: { readonly invitationId: string; readonly acceptedAt: string }) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE social_room_invitations
      SET accepted_at = ${input.acceptedAt}
      WHERE id = ${input.invitationId} AND accepted_at IS NULL AND ended_at IS NULL`;
  },
);

export const endInvitation = Effect.fn("SocialRoomsRepository.endInvitation")(function* (input: {
  readonly invitationId: string;
  readonly endedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE social_room_invitations
    SET ended_at = ${input.endedAt}
    WHERE id = ${input.invitationId} AND ended_at IS NULL`;
});

export const closeRoom = Effect.fn("SocialRoomsRepository.closeRoom")(function* (input: {
  readonly roomId: string;
  readonly closedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE social_rooms SET closed_at = ${input.closedAt}
    WHERE id = ${input.roomId} AND closed_at IS NULL`;
  yield* sql`
    UPDATE social_room_invitations SET ended_at = ${input.closedAt}
    WHERE room_id = ${input.roomId} AND ended_at IS NULL`;
  yield* sql`DELETE FROM social_room_queue_entries WHERE room_id = ${input.roomId}`;
  yield* sql`DELETE FROM social_room_edit_keys WHERE room_id = ${input.roomId}`;
});
