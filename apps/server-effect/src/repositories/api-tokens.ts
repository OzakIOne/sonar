import { API_TOKEN_SCOPES, USER_ROLES, type ApiTokenScope } from "@sonar/contract/domain";
import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { addressKey } from "../auth/address-key.ts";
import { isAddressAllowed } from "../auth/allowed-networks.ts";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import { insertSecurityEvent } from "./security-events.ts";

export const API_TOKENS_PER_ACCOUNT = 50;

const LAST_USED_PRECISION_MS = 60_000;
const ADDRESS_EVENT_WINDOW_MS = 86_400_000;
const EXPIRING_SOON_MS = 7 * 86_400_000;
const MAX_ADDRESS_EVENTS = 20;
const MAX_RECORDED_ADDRESSES = 50;
const ADDRESS_EVENT_KINDS = ["token_new_address", "token_refused_address"] as const;

const ApiTokenRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  scope: Schema.Literals(API_TOKEN_SCOPES),
  createdAt: Schema.String,
  expiresAt: Schema.NullOr(Schema.String),
  lastUsedAt: Schema.NullOr(Schema.String),
  lastUsedAddress: Schema.NullOr(Schema.String),
  allowedNetworks: Schema.fromJsonString(Schema.Array(Schema.String)),
  parentId: Schema.NullOr(Schema.String),
  fromServerKey: Schema.Number,
});

const tokenColumns = `id, name, scope, created_at AS "createdAt", expires_at AS "expiresAt",
  last_used_at AS "lastUsedAt", last_used_address AS "lastUsedAddress",
  allowed_networks AS "allowedNetworks", parent_id AS "parentId",
  CASE WHEN server_key_fingerprint IS NULL THEN 0 ELSE 1 END AS "fromServerKey"`;

const toApiToken = (row: typeof ApiTokenRow.Type) => ({
  id: row.id,
  name: row.name,
  scope: row.scope,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
  lastUsedAt: row.lastUsedAt,
  lastUsedAddress: row.lastUsedAddress,
  allowedNetworks: row.allowedNetworks,
  parentId: row.parentId,
  fromServerKey: row.fromServerKey === 1,
});

const ApiTokenParentRow = Schema.Struct({
  id: Schema.String,
  userId: Schema.String,
  expiresAt: Schema.NullOr(Schema.String),
  allowedNetworks: Schema.fromJsonString(Schema.Array(Schema.String)),
});

const ApiTokenActorRow = Schema.Struct({
  tokenId: Schema.String,
  name: Schema.String,
  scope: Schema.Literals(API_TOKEN_SCOPES),
  lastUsedAt: Schema.NullOr(Schema.String),
  lastUsedAddress: Schema.NullOr(Schema.String),
  allowedNetworks: Schema.fromJsonString(Schema.Array(Schema.String)),
  userId: Schema.String,
  username: Schema.String,
  role: Schema.Literals(USER_ROLES),
});

const AddressEventRow = Schema.Struct({
  kind: Schema.Literals(ADDRESS_EVENT_KINDS),
  address: Schema.NullOr(Schema.String),
});

export const listApiTokens = Effect.fn("ApiTokens.list")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    ApiTokenRow,
    yield* sql`
      SELECT ${sql.literal(tokenColumns)}
      FROM api_tokens WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC`,
  );
  return rows.map(toApiToken);
});

export const insertApiToken = Effect.fn("ApiTokens.insert")(function* (input: {
  readonly userId: string;
  readonly name: string;
  readonly scope: ApiTokenScope;
  readonly tokenHash: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly allowedNetworks: ReadonlyArray<string>;
  readonly parentId: string | null;
  readonly serverKeyFingerprint: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    INSERT INTO api_tokens
      (id, user_id, name, token_hash, scope, created_at, expires_at, allowed_networks,
       parent_id, server_key_fingerprint)
    SELECT ${uuidv7()}, ${input.userId}, ${input.name}, ${input.tokenHash}, ${input.scope},
      ${input.createdAt}, ${input.expiresAt}, ${JSON.stringify(input.allowedNetworks)},
      ${input.parentId}, ${input.serverKeyFingerprint}
    WHERE (SELECT COUNT(*) FROM api_tokens WHERE user_id = ${input.userId}) < ${API_TOKENS_PER_ACCOUNT}
    RETURNING ${sql.literal(tokenColumns)}`;
  const row = yield* decodeRowOption(ApiTokenRow, rows[0]);
  return Option.map(row, toApiToken);
});

export const findApiTokenParent = Effect.fn("ApiTokens.findParent")(function* (tokenId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT id, user_id AS "userId", expires_at AS "expiresAt",
      allowed_networks AS "allowedNetworks"
    FROM api_tokens WHERE id = ${tokenId}`;
  return yield* decodeRowOption(ApiTokenParentRow, rows[0]);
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

const loadLiveToken = Effect.fn("ApiTokens.loadLive")(function* (input: {
  readonly tokenHash: string;
  readonly now: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT t.id AS "tokenId", t.name, t.scope, t.last_used_at AS "lastUsedAt",
      t.last_used_address AS "lastUsedAddress", t.allowed_networks AS "allowedNetworks",
      u.id AS "userId", u.username, u.role
    FROM api_tokens t JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ${input.tokenHash} AND (t.expires_at IS NULL OR t.expires_at > ${input.now})`;
  return yield* decodeRowOption(ApiTokenActorRow, rows[0]);
});

type LoadedToken = typeof ApiTokenActorRow.Type;

const insertAddressEventIfAllowed = Effect.fn("ApiTokens.insertAddressEvent")(function* (input: {
  readonly token: LoadedToken;
  readonly kind: (typeof ADDRESS_EVENT_KINDS)[number];
  readonly address: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = nowIso();
  const since = new Date(Date.parse(now) - ADDRESS_EVENT_WINDOW_MS)
    .toISOString()
    .replace(".000Z", "Z");
  const recent = yield* decodeRows(
    AddressEventRow,
    yield* sql`
      SELECT kind, address FROM security_events
      WHERE actor_token_id = ${input.token.tokenId}
        AND ${sql.in("kind", ADDRESS_EVENT_KINDS)}
        AND created_at >= ${since}`,
  );
  if (recent.length >= MAX_ADDRESS_EVENTS) return;
  const key = addressKey(input.address);
  if (recent.some((event) => event.kind === input.kind && addressKey(event.address) === key)) {
    return;
  }
  yield* insertSecurityEvent({
    userId: input.token.userId,
    kind: input.kind,
    actor: {
      kind: "api_token",
      tokenId: input.token.tokenId,
      name: input.token.name,
      address: input.address,
    },
    subject: input.token.name,
  });
});

const recordAddressUse = Effect.fn("ApiTokens.recordAddress")(function* (input: {
  readonly token: LoadedToken;
  readonly address: string | null;
  readonly now: string;
  readonly minuteDue: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  const key = addressKey(input.address);
  const existing = yield* sql`
    SELECT address FROM api_token_addresses
    WHERE token_id = ${input.token.tokenId} AND address = ${key}`;
  if (existing.length === 0) {
    const totals = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM api_token_addresses WHERE token_id = ${input.token.tokenId}`;
    if ((totals[0]?.total ?? 0) > 0) {
      yield* insertAddressEventIfAllowed({
        token: input.token,
        kind: "token_new_address",
        address: input.address,
      });
    }
    yield* sql`
      INSERT INTO api_token_addresses (token_id, address, last_seen_at)
      VALUES (${input.token.tokenId}, ${key}, ${input.now})`;
    yield* sql`
      DELETE FROM api_token_addresses
      WHERE token_id = ${input.token.tokenId} AND address NOT IN (
        SELECT address FROM api_token_addresses WHERE token_id = ${input.token.tokenId}
        ORDER BY last_seen_at DESC, address DESC LIMIT ${MAX_RECORDED_ADDRESSES})`;
  } else {
    yield* sql`
      UPDATE api_token_addresses SET last_seen_at = ${input.now}
      WHERE token_id = ${input.token.tokenId} AND address = ${key}`;
  }
  if (input.minuteDue) {
    yield* sql`
      UPDATE api_tokens SET last_used_at = ${input.now}, last_used_address = ${input.address}
      WHERE id = ${input.token.tokenId}`;
  } else {
    yield* sql`
      UPDATE api_tokens SET last_used_address = ${input.address}
      WHERE id = ${input.token.tokenId}`;
  }
});

const tokenResult = (token: LoadedToken, addressAllowed: boolean) => ({
  tokenId: token.tokenId,
  name: token.name,
  scope: token.scope,
  user: { id: token.userId, username: token.username, role: token.role },
  addressAllowed,
});

export const useApiToken = Effect.fn("ApiTokens.use")(function* (input: {
  readonly tokenHash: string;
  readonly address: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const nowMs = yield* Clock.currentTimeMillis;
  const now = nowIso();
  const found = yield* loadLiveToken({ tokenHash: input.tokenHash, now });
  if (Option.isNone(found)) return Option.none();
  const token = found.value;
  if (!isAddressAllowed({ networks: token.allowedNetworks, address: input.address })) {
    yield* sql.withTransaction(
      insertAddressEventIfAllowed({
        token,
        kind: "token_refused_address",
        address: input.address,
      }),
    );
    return Option.some(tokenResult(token, false));
  }
  const minuteDue =
    token.lastUsedAt === null || nowMs - Date.parse(token.lastUsedAt) >= LAST_USED_PRECISION_MS;
  const addressChanged = token.lastUsedAddress !== input.address;
  if (!minuteDue && !addressChanged) return Option.some(tokenResult(token, true));
  const recorded = yield* sql.withTransaction(
    Effect.gen(function* () {
      const current = yield* loadLiveToken({ tokenHash: input.tokenHash, now: nowIso() });
      if (Option.isNone(current)) return Option.none();
      const currentToken = current.value;
      if (!isAddressAllowed({ networks: currentToken.allowedNetworks, address: input.address })) {
        yield* insertAddressEventIfAllowed({
          token: currentToken,
          kind: "token_refused_address",
          address: input.address,
        });
        return Option.some(tokenResult(currentToken, false));
      }
      const currentNowMs = yield* Clock.currentTimeMillis;
      const currentNow = nowIso();
      const currentMinuteDue =
        currentToken.lastUsedAt === null ||
        currentNowMs - Date.parse(currentToken.lastUsedAt) >= LAST_USED_PRECISION_MS;
      const currentAddressChanged = currentToken.lastUsedAddress !== input.address;
      if (currentMinuteDue || currentAddressChanged) {
        yield* recordAddressUse({
          token: currentToken,
          address: input.address,
          now: currentNow,
          minuteDue: currentMinuteDue,
        });
      }
      return Option.some(tokenResult(currentToken, true));
    }),
  );
  return recorded;
});

export const listExpiringApiTokens = Effect.fn("ApiTokens.listExpiring")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = nowIso();
  const deadline = new Date(Date.parse(now) + EXPIRING_SOON_MS).toISOString().replace(".000Z", "Z");
  const rows = yield* decodeRows(
    ApiTokenRow,
    yield* sql`
      SELECT ${sql.literal(tokenColumns)} FROM api_tokens
      WHERE user_id = ${userId} AND expires_at > ${now} AND expires_at <= ${deadline}
      ORDER BY expires_at ASC, id ASC`,
  );
  return rows.map(toApiToken);
});
