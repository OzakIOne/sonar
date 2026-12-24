import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { uuidv7, nowIso } from "../ids.ts";

const SERVER_ID_KEY = "federation_server_id";

const LAST_USED_PRECISION_MS = 60_000;

const UsedGrantRow = Schema.Struct({
  id: Schema.String,
  lastUsedAt: Schema.NullOr(Schema.String),
});

const ValueRow = Schema.Struct({ value: Schema.String });

const GrantRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  createdAt: Schema.String,
  lastUsedAt: Schema.NullOr(Schema.String),
});

export const federationServerId = Effect.fn("FederationGrants.serverId")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const read = sql`SELECT value FROM server_settings WHERE key = ${SERVER_ID_KEY}`;
  const existing = yield* decodeRowOption(ValueRow, (yield* read)[0]);
  if (Option.isSome(existing)) return existing.value.value;
  const created = uuidv7();
  yield* sql`
    INSERT INTO server_settings (key, value, updated_at)
    VALUES (${SERVER_ID_KEY}, ${created}, ${nowIso()})
    ON CONFLICT (key) DO NOTHING`;
  const stored = yield* decodeRowOption(ValueRow, (yield* read)[0]);
  return Option.match(stored, { onNone: () => created, onSome: (row) => row.value });
});

export const listFederationGrants = Effect.fn("FederationGrants.list")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* decodeRows(
    GrantRow,
    yield* sql`
      SELECT id, name, created_at AS "createdAt", last_used_at AS "lastUsedAt"
      FROM federation_grants ORDER BY created_at, id`,
  );
});

export const insertFederationGrant = Effect.fn("FederationGrants.insert")(function* (input: {
  readonly name: string;
  readonly tokenHash: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const grant = { id: uuidv7(), name: input.name, createdAt: nowIso(), lastUsedAt: null };
  yield* sql`
    INSERT INTO federation_grants (id, name, token_hash, created_at)
    VALUES (${grant.id}, ${grant.name}, ${input.tokenHash}, ${grant.createdAt})`;
  return grant;
});

const DeletedGrantRow = Schema.Struct({ id: Schema.String, name: Schema.String });

export const deleteFederationGrant = Effect.fn("FederationGrants.delete")(function* (
  grantId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`DELETE FROM federation_grants WHERE id = ${grantId} RETURNING id, name`;
  return yield* decodeRowOption(DeletedGrantRow, rows[0]);
});

export const useFederationGrant = Effect.fn("FederationGrants.use")(function* (tokenHash: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id, last_used_at AS "lastUsedAt" FROM federation_grants WHERE token_hash = ${tokenHash}`;
  const grant = yield* decodeRowOption(UsedGrantRow, rows[0]);
  if (Option.isNone(grant)) return false;
  const now = nowIso();
  const lastUsedAt = grant.value.lastUsedAt;
  if (lastUsedAt === null || Date.parse(now) - Date.parse(lastUsedAt) >= LAST_USED_PRECISION_MS) {
    yield* sql`UPDATE federation_grants SET last_used_at = ${now} WHERE id = ${grant.value.id}`;
  }
  return true;
});
