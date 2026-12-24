import { API_TOKEN_SCOPES, type ApiTokenScope } from "@sonar/contract/domain";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRows } from "../db/decode.ts";

const LinkedTokenRow = Schema.Struct({
  id: Schema.String,
  userId: Schema.String,
  scope: Schema.Literals(API_TOKEN_SCOPES),
  fingerprint: Schema.String,
});

export interface ServerKeyLinkedToken {
  readonly id: string;
  readonly userId: string;
  readonly scope: ApiTokenScope;
  readonly fingerprint: string;
}

const SessionIdRow = Schema.Struct({ id: Schema.String });
const TableNameRow = Schema.Struct({ name: Schema.String });

export const apiTokenTablesReady = Effect.fn("ServerKeyTokens.tablesReady")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    TableNameRow,
    yield* sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'api_tokens'`,
  );
  return rows.length > 0;
});

export const listServerKeyLinkedTokens = Effect.fn("ServerKeyTokens.listLinked")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    LinkedTokenRow,
    yield* sql`
      SELECT id, user_id AS "userId", scope, server_key_fingerprint AS "fingerprint"
      FROM api_tokens
      WHERE server_key_fingerprint IS NOT NULL
      ORDER BY created_at ASC, id ASC`,
  );
  return rows satisfies ReadonlyArray<ServerKeyLinkedToken>;
});

export const listServerTokenSessionIds = Effect.fn("ServerKeyTokens.listSessions")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    SessionIdRow,
    yield* sql`SELECT id FROM sessions WHERE id LIKE 'server-token:%' ORDER BY id ASC`,
  );
  return rows.map((row) => row.id);
});
