import { Clock, Context, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";
import { uuidv7 } from "../ids.ts";
import { inTransaction } from "../repositories/social-accounts.ts";
import {
  findTasteBlend,
  grantRecipientConsent,
  insertTasteBlend,
  listAvailableFavoriteTrackIds,
  listTasteBlendsFor,
  revokeConsent,
  type TasteBlendRow,
} from "../repositories/taste-blends.ts";
import { SocialNotFound } from "./errors.ts";
import {
  INVITATION_TTL_MS,
  isBefore,
  loadPeers,
  resolveRecipient,
  timestampAt,
  type SocialPeer,
} from "./peers.ts";
import { computeTasteBlend, type TasteBlendResult } from "./taste-score.ts";

type BlendState = "pending" | "active" | "inactive";

export type MyTasteBlendRecord =
  | { readonly kind: "pending_sent"; readonly blendId: string; readonly expiresAt: string }
  | {
      readonly kind: "pending_received";
      readonly blendId: string;
      readonly inviter: SocialPeer;
      readonly expiresAt: string;
    }
  | { readonly kind: "active"; readonly blendId: string; readonly peer: SocialPeer };

const stateOf = (blend: TasteBlendRow, nowMs: number): BlendState => {
  if (blend.inviter_revoked_at !== null || blend.recipient_revoked_at !== null) return "inactive";
  if (blend.recipient_id === null) {
    return isBefore(blend.expires_at, nowMs) ? "pending" : "inactive";
  }
  if (blend.recipient_granted_at !== null) return "active";
  return isBefore(blend.expires_at, nowMs) ? "pending" : "inactive";
};

const isParty = (blend: TasteBlendRow, userId: string): boolean =>
  blend.inviter_id === userId || blend.recipient_id === userId;

const requireBlend = <E, R>(found: Effect.Effect<Option.Option<TasteBlendRow>, E, R>) =>
  Effect.flatMap(found, (blend) =>
    Option.match(blend, {
      onNone: () => Effect.fail(new SocialNotFound()),
      onSome: Effect.succeed,
    }),
  );

export class TasteBlends extends Context.Service<
  TasteBlends,
  {
    readonly invite: (input: {
      readonly inviterId: string;
      readonly recipientUsername: string;
    }) => Effect.Effect<{ readonly blendId: string; readonly expiresAt: string }>;
    readonly list: (input: {
      readonly userId: string;
      readonly limit: number;
      readonly offset: number;
    }) => Effect.Effect<{
      readonly items: ReadonlyArray<MyTasteBlendRecord>;
      readonly total: number;
      readonly limit: number;
      readonly offset: number;
    }>;
    readonly preview: (input: {
      readonly userId: string;
      readonly blendId: string;
    }) => Effect.Effect<
      { readonly inviter: SocialPeer; readonly expiresAt: string },
      SocialNotFound
    >;
    readonly accept: (input: {
      readonly userId: string;
      readonly blendId: string;
    }) => Effect.Effect<void, SocialNotFound>;
    readonly revoke: (input: {
      readonly userId: string;
      readonly blendId: string;
    }) => Effect.Effect<void, SocialNotFound>;
    readonly result: (input: {
      readonly userId: string;
      readonly blendId: string;
    }) => Effect.Effect<TasteBlendResult, SocialNotFound>;
  }
>()("sonar/social/TasteBlends") {
  static readonly layer = Layer.effect(
    TasteBlends,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const withDatabase = Effect.provideService(SqlClient.SqlClient, sql);

      const invite = Effect.fn("TasteBlends.invite")(
        function* (input: { readonly inviterId: string; readonly recipientUsername: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          const recipientId = yield* resolveRecipient({
            senderId: input.inviterId,
            recipientUsername: input.recipientUsername,
          });
          const created = { blendId: uuidv7(), expiresAt: timestampAt(nowMs + INVITATION_TTL_MS) };
          yield* inTransaction(
            insertTasteBlend({
              ...created,
              inviterId: input.inviterId,
              recipientId,
              createdAt: timestampAt(nowMs),
            }),
          );
          return created;
        },
        withDatabase,
        Effect.orDie,
      );

      const list = Effect.fn("TasteBlends.list")(
        function* (input: {
          readonly userId: string;
          readonly limit: number;
          readonly offset: number;
        }) {
          const nowMs = yield* Clock.currentTimeMillis;
          const blends = yield* listTasteBlendsFor(input.userId);
          const peers = yield* loadPeers(
            blends.flatMap((blend) =>
              blend.recipient_id === null
                ? [blend.inviter_id]
                : [blend.inviter_id, blend.recipient_id],
            ),
          );
          const records: Array<{
            readonly createdAt: string;
            readonly record: MyTasteBlendRecord;
          }> = [];
          for (const blend of blends) {
            const state = stateOf(blend, nowMs);
            const isInviter = blend.inviter_id === input.userId;
            if (state === "active") {
              const peerId = isInviter ? blend.recipient_id : blend.inviter_id;
              const peer = peerId === null ? undefined : peers.get(peerId);
              if (peer !== undefined) {
                records.push({
                  createdAt: blend.created_at,
                  record: { kind: "active", blendId: blend.id, peer },
                });
              }
              continue;
            }
            if (state !== "pending") continue;
            if (isInviter) {
              records.push({
                createdAt: blend.created_at,
                record: { kind: "pending_sent", blendId: blend.id, expiresAt: blend.expires_at },
              });
              continue;
            }
            const inviter = peers.get(blend.inviter_id);
            if (inviter !== undefined) {
              records.push({
                createdAt: blend.created_at,
                record: {
                  kind: "pending_received",
                  blendId: blend.id,
                  inviter,
                  expiresAt: blend.expires_at,
                },
              });
            }
          }
          records.sort((left, right) => {
            if (left.createdAt !== right.createdAt)
              return left.createdAt < right.createdAt ? 1 : -1;
            if (left.record.blendId === right.record.blendId) return 0;
            return left.record.blendId < right.record.blendId ? -1 : 1;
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

      const preview = Effect.fn("TasteBlends.preview")(
        function* (input: { readonly userId: string; readonly blendId: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          return yield* inTransaction(
            Effect.gen(function* () {
              const blend = yield* requireBlend(findTasteBlend(input.blendId));
              if (!isParty(blend, input.userId) || stateOf(blend, nowMs) !== "pending") {
                return yield* new SocialNotFound();
              }
              const peers = yield* loadPeers([blend.inviter_id]);
              const inviter = peers.get(blend.inviter_id);
              if (inviter === undefined) return yield* new SocialNotFound();
              return { inviter, expiresAt: blend.expires_at };
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      const accept = Effect.fn("TasteBlends.accept")(
        function* (input: { readonly userId: string; readonly blendId: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          yield* inTransaction(
            Effect.gen(function* () {
              const blend = yield* requireBlend(findTasteBlend(input.blendId));
              if (blend.recipient_id !== input.userId) return yield* new SocialNotFound();
              const state = stateOf(blend, nowMs);
              if (state === "active") return;
              if (state !== "pending") return yield* new SocialNotFound();
              yield* grantRecipientConsent({
                blendId: blend.id,
                recipientId: input.userId,
                grantedAt: timestampAt(nowMs),
              });
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      const revoke = Effect.fn("TasteBlends.revoke")(
        function* (input: { readonly userId: string; readonly blendId: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          yield* inTransaction(
            Effect.gen(function* () {
              const blend = yield* requireBlend(findTasteBlend(input.blendId));
              const state = stateOf(blend, nowMs);
              const allowed =
                (state === "active" && isParty(blend, input.userId)) ||
                (state === "pending" && blend.inviter_id === input.userId);
              if (!allowed) return yield* new SocialNotFound();
              yield* revokeConsent({
                blendId: blend.id,
                userId: input.userId,
                revokedAt: timestampAt(nowMs),
              });
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      const result = Effect.fn("TasteBlends.result")(
        function* (input: { readonly userId: string; readonly blendId: string }) {
          const nowMs = yield* Clock.currentTimeMillis;
          return yield* inTransaction(
            Effect.gen(function* () {
              const blend = yield* requireBlend(findTasteBlend(input.blendId));
              if (
                blend.recipient_id === null ||
                !isParty(blend, input.userId) ||
                stateOf(blend, nowMs) !== "active"
              ) {
                return yield* new SocialNotFound();
              }
              const first = yield* listAvailableFavoriteTrackIds(blend.inviter_id);
              const second = yield* listAvailableFavoriteTrackIds(blend.recipient_id);
              return computeTasteBlend({ first, second });
            }),
          );
        },
        withDatabase,
        Effect.catchTag(["SqlError", "RowDecodeError"], Effect.die),
      );

      return TasteBlends.of({ invite, list, preview, accept, revoke, result });
    }),
  );
}
