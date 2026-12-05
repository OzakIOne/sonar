import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption } from "../db/decode.ts";

const SubsonicCredentialRowSchema = Schema.Struct({
  user_id: Schema.String,
  password_enc: Schema.String,
  created_at: Schema.String,
});

export const findSubsonicCredential = Effect.fn("SubsonicCredentials.findByUser")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT user_id, password_enc, created_at FROM subsonic_credentials WHERE user_id = ${userId}`;
  return yield* decodeRowOption(SubsonicCredentialRowSchema, rows[0]);
});

export const findSubsonicCredentialByApiKeyHash = Effect.fn("SubsonicCredentials.findByApiKeyHash")(
  function* (apiKeyHash: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
    SELECT user_id, password_enc, created_at FROM subsonic_credentials
    WHERE api_key_hash = ${apiKeyHash}`;
    return yield* decodeRowOption(SubsonicCredentialRowSchema, rows[0]);
  },
);

export const replaceSubsonicCredential = Effect.fn("SubsonicCredentials.replace")(
  function* (input: {
    readonly userId: string;
    readonly passwordEnc: string;
    readonly apiKeyHash: string;
    readonly createdAt: string;
  }) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
    INSERT INTO subsonic_credentials (user_id, password_enc, api_key_hash, created_at)
    VALUES (${input.userId}, ${input.passwordEnc}, ${input.apiKeyHash}, ${input.createdAt})
    ON CONFLICT (user_id) DO UPDATE SET
      password_enc = excluded.password_enc,
      api_key_hash = excluded.api_key_hash,
      created_at = excluded.created_at`;
  },
);

export const deleteSubsonicCredential = Effect.fn("SubsonicCredentials.delete")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM subsonic_credentials WHERE user_id = ${userId}`;
});
