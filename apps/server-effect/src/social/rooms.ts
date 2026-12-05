import { Clock, Context, Effect, Layer, Option, Result } from "effect";
import { SqlClient } from "effect/sql";
import { uuidv7 } from "../ids.ts";
import {
  acceptInvitation,
  advanceQueueVersion,
  closeRoom,
  endInvitation,
  findEditKey,
  findRoomAccessByInvitation,
  findRoomAccessByRoom,
  insertRoom,
  isTrackAvailable,
  listQueue,
  listRoomAccessFor,
  recordEditKey,
  replaceQueue,
  type RoomAccessRow,
} from "../repositories/social-rooms.ts";
import { inTransaction } from "../repositories/social-accounts.ts";
import { RoomQueueConflict, RoomQueueRejected, SocialForbidden, SocialNotFound } from "./errors.ts";
import {
  INVITATION_TTL_MS,
  isBefore,
  loadPeers,
  resolveRecipient,
  timestampAt,
  type SocialPeer,
} from "./peers.ts";
import { applyQueueEdit, mutationFingerprint, type RoomQueueMutation } from "./room-queue.ts";

const EDIT_KEY_RETENTION_MS = 24 * 60 * 60 * 1000;

type RoomRole = "host" | "guest";

export type MyRoomRecord =
  | { readonly kind: "hosted"; readonly roomId: string; readonly invitationId: string | null }
  | {
      readonly kind: "pending_invitation";
      readonly invitationId: string;
      readonly inviter: SocialPeer;
      readonly expiresAt: string;
    }
  | { readonly kind: "guest"; readonly roomId: string; readonly invitationId: string };

const hasActiveGuest = (access: RoomAccessRow): boolean =>
  access.recipient_id !== null && access.accepted_at !== null && access.ended_at === null;

const isPendingAt = (access: RoomAccessRow, nowMs: number): boolean =>
  access.accepted_at === null && access.ended_at === null && isBefore(access.expires_at, nowMs);

const roleOf = (access: RoomAccessRow, userId: string): RoomRole | undefined => {
  if (access.closed_at !== null) return undefined;
  if (access.host_id === userId) return "host";
  if (hasActiveGuest(access) && access.recipient_id === userId) return "guest";
  return undefined;
};

const requireAccess = <E, R>(found: Effect.Effect<Option.Option<RoomAccessRow>, E, R>) =>
  Effect.flatMap(found, (access) =>
    Option.match(access, {
      onNone: () => Effect.fail(new SocialNotFound()),
      onSome: (row) =>
        row.closed_at === null ? Effect.succeed(row) : Effect.fail(new SocialNotFound()),
    }),
  );

const requirePeer = (peers: ReadonlyMap<string, SocialPeer>, userId: string) => {
  const peer = peers.get(userId);
  return peer === undefined ? Effect.fail(new SocialNotFound()) : Effect.succeed(peer);
};

const recordKeyOf = (record: MyRoomRecord): string =>
  record.kind === "pending_invitation" ? record.invitationId : record.roomId;

export class SocialRooms extends Context.Service<
  SocialRooms,
  {
    readonly create: (input: {
      readonly hostId: string;
      readonly recipientUsername: string;
    }) => Effect.Effect<{
      readonly roomId: string;
      readonly invitationId: string;
      readonly expiresAt: string;
    }>;
    readonly list: (input: {
      readonly userId: string;
      readonly limit: number;
      readonly offset: number;
    }) => Effect.Effect<{
      readonly items: ReadonlyArray<MyRoomRecord>;
      readonly total: number;
      readonly limit: number;
      readonly offset: number;
    }>;
    readonly read: (input: { readonly userId: string; readonly roomId: string }) => Effect.Effect<
      {
        readonly roomId: string;
        readonly host: SocialPeer;
        readonly guest: SocialPeer | null;
        readonly queueVersion: number;
        readonly queue: ReadonlyArray<{ readonly entryId: string; readonly trackId: string }>;
      },
      SocialNotFound
    >;
    readonly mutate: (input: {
      readonly userId: string;
      readonly roomId: string;
      readonly idempotencyKey: string;
      readonly mutation: RoomQueueMutation;
    }) => Effect.Effect<
      void,
      SocialNotFound | SocialForbidden | RoomQueueConflict | RoomQueueRejected
    >;
    readonly close: (input: {
      readonly userId: string;
      readonly roomId: string;
    }) => Effect.Effect<void, SocialNotFound>;
    readonly previewInvitation: (input: {
      readonly userId: string;
      readonly invitationId: string;
    }) => Effect.Effect<
      { readonly inviter: SocialPeer; readonly expiresAt: string },
      SocialNotFound
    >;
    readonly acceptInvitation: (input: {
      readonly userId: string;
      readonly invitationId: string;
    }) => Effect.Effect<{ readonly roomId: string }, SocialNotFound>;
    readonly endInvitation: (input: {
      readonly userId: string;
      readonly invitationId: string;
    }) => Effect.Effect<void, SocialNotFound>;
  }
>()("sonar/social/SocialRooms") {
  static readonly layer = Layer.effect(
    SocialRooms,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const withDatabase = Effect.provideService(SqlClient.SqlClient, sql);

      const create = Effect.fn("SocialRooms.create")(
        function* (input: { readonly hostId: string; readonly recipientUsername: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          const recipientId = yield* resolveRecipient({
            senderId: input.hostId,
            recipientUsername: input.recipientUsername,
          });
          const created = {
            roomId: uuidv7(),
            invitationId: uuidv7(),
            expiresAt: timestampAt(nowMs + INVITATION_TTL_MS),
          };
          yield* inTransaction(
            insertRoom({
              ...created,
              hostId: input.hostId,
              recipientId,
              createdAt: timestampAt(nowMs),
            }),
          );
          return created;
        },
        withDatabase,
        Effect.orDie,
      );

      const list = Effect.fn("SocialRooms.list")(
        function* (input: {
          readonly userId: string;
          readonly limit: number;
          readonly offset: number;
        }) {
          const nowMs = yield* Clock.currentTimeMillis;
          const rows = yield* listRoomAccessFor(input.userId);
          const peers = yield* loadPeers(rows.map((row) => row.host_id));
          const records: Array<{ readonly createdAt: string; readonly record: MyRoomRecord }> = [];
          for (const row of rows) {
            const createdAt = row.room_created_at;
            if (row.host_id === input.userId) {
              const visible = isPendingAt(row, nowMs) || hasActiveGuest(row);
              records.push({
                createdAt,
                record: {
                  kind: "hosted",
                  roomId: row.room_id,
                  invitationId: visible ? row.invitation_id : null,
                },
              });
              continue;
            }
            if (row.recipient_id !== input.userId) continue;
            if (hasActiveGuest(row)) {
              records.push({
                createdAt,
                record: { kind: "guest", roomId: row.room_id, invitationId: row.invitation_id },
              });
              continue;
            }
            const inviter = peers.get(row.host_id);
            if (isPendingAt(row, nowMs) && inviter !== undefined) {
              records.push({
                createdAt,
                record: {
                  kind: "pending_invitation",
                  invitationId: row.invitation_id,
                  inviter,
                  expiresAt: row.expires_at,
                },
              });
            }
          }
          records.sort((left, right) => {
            if (left.createdAt !== right.createdAt)
              return left.createdAt < right.createdAt ? 1 : -1;
            const leftKey = recordKeyOf(left.record);
            const rightKey = recordKeyOf(right.record);
            if (leftKey === rightKey) return 0;
            return leftKey < rightKey ? -1 : 1;
          });
          return {
            items: records
              .slice(input.offset, input.offset + input.limit)
              .map((entry) => entry.record),
            total: records.length,
            limit: input.limit,
            offset: input.offset,
          };
        },
        withDatabase,
        Effect.orDie,
      );

      const read = Effect.fn("SocialRooms.read")(
        function* (input: { readonly userId: string; readonly roomId: string }) {
          return yield* inTransaction(
            Effect.gen(function* () {
              const access = yield* requireAccess(findRoomAccessByRoom(input.roomId));
              if (roleOf(access, input.userId) === undefined) {
                return yield* new SocialNotFound();
              }
              const guestId = hasActiveGuest(access) ? access.recipient_id : null;
              const peers = yield* loadPeers(
                guestId === null ? [access.host_id] : [access.host_id, guestId],
              );
              const host = yield* requirePeer(peers, access.host_id);
              const guest = guestId === null ? null : (peers.get(guestId) ?? null);
              const queue = yield* listQueue(access.room_id);
              return {
                roomId: access.room_id,
                host,
                guest,
                queueVersion: access.queue_version,
                queue: queue.map((entry) => ({ entryId: entry.id, trackId: entry.track_id })),
              };
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      const mutate = Effect.fn("SocialRooms.mutate")(
        function* (input: {
          readonly userId: string;
          readonly roomId: string;
          readonly idempotencyKey: string;
          readonly mutation: RoomQueueMutation;
        }) {
          const nowMs = yield* Clock.currentTimeMillis;
          const requestHash = mutationFingerprint(input.mutation);
          yield* inTransaction(
            Effect.gen(function* () {
              const access = yield* requireAccess(findRoomAccessByRoom(input.roomId));
              const role = roleOf(access, input.userId);
              if (role === undefined) return yield* new SocialNotFound();
              if (input.mutation.edit.kind === "claim" && role !== "host") {
                return yield* new SocialForbidden();
              }
              const recorded = yield* findEditKey({
                roomId: access.room_id,
                userId: input.userId,
                key: input.idempotencyKey,
                notBefore: timestampAt(nowMs - EDIT_KEY_RETENTION_MS),
              });
              if (Option.isSome(recorded)) {
                if (recorded.value.request_hash === requestHash) return;
                return yield* new RoomQueueConflict({ reason: "idempotency_key_reused" });
              }
              if (access.queue_version !== input.mutation.expectedVersion) {
                return yield* new RoomQueueConflict({ reason: "room_queue_stale" });
              }
              if (access.queue_version >= Number.MAX_SAFE_INTEGER) {
                return yield* new RoomQueueConflict({ reason: "room_queue_version_exhausted" });
              }
              const edit = input.mutation.edit;
              if (edit.kind === "append" && !(yield* isTrackAvailable(edit.trackId))) {
                return yield* new RoomQueueRejected({ reason: "room_track_unavailable" });
              }
              const queue = yield* listQueue(access.room_id);
              const next = applyQueueEdit({ queue, edit, newEntryId: uuidv7() });
              if (Result.isFailure(next)) {
                return yield* next.failure === "room_queue_full"
                  ? new RoomQueueConflict({ reason: "room_queue_full" })
                  : new RoomQueueRejected({ reason: "room_queue_entry_invalid" });
              }
              const advanced = yield* advanceQueueVersion({
                roomId: access.room_id,
                expectedVersion: input.mutation.expectedVersion,
              });
              if (!advanced) return yield* new RoomQueueConflict({ reason: "room_queue_stale" });
              yield* replaceQueue({ roomId: access.room_id, entries: next.success });
              yield* recordEditKey({
                roomId: access.room_id,
                userId: input.userId,
                key: input.idempotencyKey,
                requestHash,
                responseStatus: 204,
                createdAt: timestampAt(nowMs),
                expiredBefore: timestampAt(nowMs - EDIT_KEY_RETENTION_MS),
              });
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      const close = Effect.fn("SocialRooms.close")(
        function* (input: { readonly userId: string; readonly roomId: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          yield* inTransaction(
            Effect.gen(function* () {
              const access = yield* requireAccess(findRoomAccessByRoom(input.roomId));
              if (access.host_id !== input.userId) return yield* new SocialNotFound();
              yield* closeRoom({ roomId: access.room_id, closedAt: timestampAt(nowMs) });
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      const previewInvitation = Effect.fn("SocialRooms.previewInvitation")(
        function* (input: { readonly userId: string; readonly invitationId: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          return yield* inTransaction(
            Effect.gen(function* () {
              const access = yield* requireAccess(findRoomAccessByInvitation(input.invitationId));
              const allowed =
                access.host_id === input.userId || access.recipient_id === input.userId;
              if (!allowed || !isPendingAt(access, nowMs)) return yield* new SocialNotFound();
              const peers = yield* loadPeers([access.host_id]);
              const inviter = yield* requirePeer(peers, access.host_id);
              return { inviter, expiresAt: access.expires_at };
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      const accept = Effect.fn("SocialRooms.acceptInvitation")(
        function* (input: { readonly userId: string; readonly invitationId: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          return yield* inTransaction(
            Effect.gen(function* () {
              const access = yield* requireAccess(findRoomAccessByInvitation(input.invitationId));
              if (access.recipient_id !== input.userId) return yield* new SocialNotFound();
              if (hasActiveGuest(access)) return { roomId: access.room_id };
              if (!isPendingAt(access, nowMs)) return yield* new SocialNotFound();
              yield* acceptInvitation({
                invitationId: access.invitation_id,
                acceptedAt: timestampAt(nowMs),
              });
              return { roomId: access.room_id };
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      const endInvitationOf = Effect.fn("SocialRooms.endInvitation")(
        function* (input: { readonly userId: string; readonly invitationId: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          yield* inTransaction(
            Effect.gen(function* () {
              const access = yield* requireAccess(findRoomAccessByInvitation(input.invitationId));
              const hostEnds =
                access.host_id === input.userId &&
                (hasActiveGuest(access) || isPendingAt(access, nowMs));
              const guestLeaves = hasActiveGuest(access) && access.recipient_id === input.userId;
              if (!hostEnds && !guestLeaves) return yield* new SocialNotFound();
              yield* endInvitation({
                invitationId: access.invitation_id,
                endedAt: timestampAt(nowMs),
              });
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      return SocialRooms.of({
        create,
        list,
        read,
        mutate,
        close,
        previewInvitation,
        acceptInvitation: accept,
        endInvitation: endInvitationOf,
      });
    }),
  );
}
