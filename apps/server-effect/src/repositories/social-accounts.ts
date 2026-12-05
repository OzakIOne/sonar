import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRows } from "../db/decode.ts";

const PeerRowSchema = Schema.Struct({
  id: Schema.String,
  display_name: Schema.NullOr(Schema.String),
  username: Schema.String,
});

export type PeerRow = typeof PeerRowSchema.Type;

export const inTransaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect));

export const findUserIdByExactUsername = Effect.fn("SocialRepository.findUserIdByExactUsername")(
  function* (username: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      readonly id: string;
    }>`SELECT id FROM users WHERE username = ${username} COLLATE BINARY LIMIT 1`;
    return Option.fromNullishOr(rows[0]?.id);
  },
);

export const findPeers = Effect.fn("SocialRepository.findPeers")(function* (
  userIds: ReadonlyArray<string>,
) {
  if (userIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id, display_name, username FROM users WHERE ${sql.in("id", userIds)}`;
  return yield* decodeRows(PeerRowSchema, rows);
});
