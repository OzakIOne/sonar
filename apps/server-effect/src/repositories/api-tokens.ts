import { API_TOKEN_SCOPES, USER_ROLES, type ApiTokenScope } from "@sonar/contract/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso, uuidv7 } from "../ids.ts";

export const API_TOKENS_PER_ACCOUNT = 50;

const LAST_USED_PRECISION_MS = 60_000;

const ApiTokenRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  scope: Schema.Literals(API_TOKEN_SCOPES),
  createdAt: Schema.String,
  expiresAt: Schema.NullOr(Schema.String),
  lastUsedAt: Schema.NullOr(Schema.String),
});

const ApiTokenActorRow = Schema.Struct({
  tokenId: Schema.String,
  name: Schema.String,
  scope: Schema.Literals(API_TOKEN_SCOPES),
  lastUsedAt: Schema.NullOr(Schema.String),
  userId: Schema.String,
  username: Schema.String,
  role: Schema.Literals(USER_ROLES),
});

export const listApiTokens = Effect.fn("ApiTokens.list")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* decodeRows(
    ApiTokenRow,
    yield* sql`
      SELECT id, name, scope, created_at AS "createdAt", expires_at AS "expiresAt",
        last_used_at AS "lastUsedAt"
      FROM api_tokens WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC`,
  );
});

export const insertApiToken = Effect.fn("ApiTokens.insert")(function* (input: {
  readonly userId: string;
  readonly name: string;
  readonly scope: ApiTokenScope;
  readonly tokenHash: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    INSERT INTO api_tokens (id, user_id, name, token_hash, scope, created_at, expires_at)
    SELECT ${uuidv7()}, ${input.userId}, ${input.name}, ${input.tokenHash}, ${input.scope},
      ${input.createdAt}, ${input.expiresAt}
    WHERE (SELECT COUNT(*) FROM api_tokens WHERE user_id = ${input.userId}) < ${API_TOKENS_PER_ACCOUNT}
    RETURNING id, name, scope, created_at AS "createdAt", expires_at AS "expiresAt",
      last_used_at AS "lastUsedAt"`;
  return yield* decodeRowOption(ApiTokenRow, rows[0]);
});

const RemovedTokenRow = Schema.Struct({ id: Schema.String, name: Schema.String });

/** Lists the family first: the foreign key would delete the children without returning them. */
export const deleteTokenFamily = Effect.fn("ApiTokens.deleteFamily")(function* (input: {
  readonly userId: string;
  readonly tokenId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const family = yield* decodeRows(
    RemovedTokenRow,
    yield* sql`
      WITH RECURSIVE family (id, name) AS (
        SELECT id, name FROM api_tokens WHERE id = ${input.tokenId} AND user_id = ${input.userId}
        UNION
        SELECT child.id, child.name FROM api_tokens child JOIN family ON child.parent_id = family.id
      )
      SELECT id, name FROM family`,
  );
  yield* sql`DELETE FROM api_tokens WHERE id = ${input.tokenId} AND user_id = ${input.userId}`;
  return family;
});

export const deleteUserApiTokens = Effect.fn("ApiTokens.deleteForUser")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM api_tokens WHERE user_id = ${userId}`;
});

export const isApiTokenLive = Effect.fn("ApiTokens.isLive")(function* (tokenId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id FROM api_tokens
    WHERE id = ${tokenId} AND (expires_at IS NULL OR expires_at > ${nowIso()})`;
  return rows.length > 0;
});

export const useApiToken = Effect.fn("ApiTokens.use")(function* (tokenHash: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = nowIso();
  const rows = yield* sql`
    SELECT t.id AS "tokenId", t.name, t.scope, t.last_used_at AS "lastUsedAt", u.id AS "userId",
      u.username, u.role
    FROM api_tokens t JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ${tokenHash} AND (t.expires_at IS NULL OR t.expires_at > ${now})`;
  const actor = yield* decodeRowOption(ApiTokenActorRow, rows[0]);
  if (Option.isNone(actor)) return Option.none();
  const { lastUsedAt, tokenId } = actor.value;
  if (lastUsedAt === null || Date.parse(now) - Date.parse(lastUsedAt) >= LAST_USED_PRECISION_MS) {
    yield* sql`UPDATE api_tokens SET last_used_at = ${now} WHERE id = ${tokenId}`;
  }
  return Option.some({
    tokenId,
    name: actor.value.name,
    scope: actor.value.scope,
    user: { id: actor.value.userId, username: actor.value.username, role: actor.value.role },
  });
});
