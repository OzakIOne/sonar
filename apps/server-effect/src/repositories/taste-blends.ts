import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";

const TasteBlendRowSchema = Schema.Struct({
  id: Schema.String,
  inviter_id: Schema.String,
  recipient_id: Schema.NullOr(Schema.String),
  expires_at: Schema.String,
  created_at: Schema.String,
  inviter_revoked_at: Schema.NullOr(Schema.String),
  recipient_granted_at: Schema.NullOr(Schema.String),
  recipient_revoked_at: Schema.NullOr(Schema.String),
});

export type TasteBlendRow = typeof TasteBlendRowSchema.Type;

const selectBlend = `
  SELECT b.id, b.inviter_id, b.recipient_id, b.expires_at, b.created_at,
         inviter.revoked_at AS inviter_revoked_at,
         recipient.granted_at AS recipient_granted_at,
         recipient.revoked_at AS recipient_revoked_at
  FROM taste_blends b
  LEFT JOIN taste_blend_consents inviter
    ON inviter.blend_id = b.id AND inviter.user_id = b.inviter_id
  LEFT JOIN taste_blend_consents recipient
    ON recipient.blend_id = b.id AND recipient.user_id = b.recipient_id`;

export const insertTasteBlend = Effect.fn("TasteBlendsRepository.insertTasteBlend")(
  function* (input: {
    readonly blendId: string;
    readonly inviterId: string;
    readonly recipientId: string | null;
    readonly createdAt: string;
    readonly expiresAt: string;
  }) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO taste_blends (id, inviter_id, recipient_id, expires_at, created_at)
      VALUES (${input.blendId}, ${input.inviterId}, ${input.recipientId}, ${input.expiresAt},
              ${input.createdAt})`;
    yield* sql`
      INSERT INTO taste_blend_consents (blend_id, user_id, granted_at, revoked_at)
      VALUES (${input.blendId}, ${input.inviterId}, ${input.createdAt}, NULL)`;
  },
);

export const findTasteBlend = Effect.fn("TasteBlendsRepository.findTasteBlend")(function* (
  blendId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`${sql.literal(selectBlend)} WHERE b.id = ${blendId}`;
  return yield* decodeRowOption(TasteBlendRowSchema, rows[0]);
});

export const listTasteBlendsFor = Effect.fn("TasteBlendsRepository.listTasteBlendsFor")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`${sql.literal(selectBlend)}
      WHERE b.inviter_id = ${userId} OR b.recipient_id = ${userId}`;
  return yield* decodeRows(TasteBlendRowSchema, rows);
});

export const grantRecipientConsent = Effect.fn("TasteBlendsRepository.grantRecipientConsent")(
  function* (input: {
    readonly blendId: string;
    readonly recipientId: string;
    readonly grantedAt: string;
  }) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO taste_blend_consents (blend_id, user_id, granted_at, revoked_at)
      VALUES (${input.blendId}, ${input.recipientId}, ${input.grantedAt}, NULL)
      ON CONFLICT (blend_id, user_id) DO NOTHING`;
  },
);

export const revokeConsent = Effect.fn("TasteBlendsRepository.revokeConsent")(function* (input: {
  readonly blendId: string;
  readonly userId: string;
  readonly revokedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE taste_blend_consents SET revoked_at = ${input.revokedAt}
    WHERE blend_id = ${input.blendId} AND user_id = ${input.userId} AND revoked_at IS NULL`;
});

export const listAvailableFavoriteTrackIds = Effect.fn(
  "TasteBlendsRepository.listAvailableFavoriteTrackIds",
)(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly track_id: string }>`
    SELECT f.track_id FROM track_favorites f
    JOIN tracks t ON t.id = f.track_id AND t.missing = 0
    WHERE f.user_id = ${userId}`;
  return rows.map((row) => row.track_id);
});
