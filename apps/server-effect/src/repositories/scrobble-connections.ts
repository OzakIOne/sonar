import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso } from "../ids.ts";

export interface ScrobbleConnection {
  readonly service: string;
  readonly credentialsEnc: string;
  readonly username: string | null;
  readonly address: string | null;
  readonly pendingScrobbles: number;
  readonly lastError: string | null;
}

const ConnectionRow = Schema.Struct({
  service: Schema.String,
  credentials_enc: Schema.String,
  username: Schema.NullOr(Schema.String),
  address: Schema.NullOr(Schema.String),
  pending: Schema.Number,
  last_error: Schema.NullOr(Schema.String),
});

const AddressRow = Schema.Struct({ address: Schema.String });

export const listScrobbleConnections = Effect.fn("Scrobble.listConnections")(function* (
  userId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    ConnectionRow,
    yield* sql`
      SELECT c.service, c.credentials_enc, c.username, c.address,
        (SELECT COUNT(*) FROM scrobble_outbox o JOIN plays p ON p.id = o.play_id
         WHERE p.user_id = c.user_id AND o.service = c.service AND o.delivered_at IS NULL) AS pending,
        (SELECT o.last_error FROM scrobble_outbox o JOIN plays p ON p.id = o.play_id
         WHERE p.user_id = c.user_id AND o.service = c.service
           AND o.delivered_at IS NULL AND o.last_error IS NOT NULL
         ORDER BY p.played_at DESC, o.play_id DESC LIMIT 1) AS last_error
      FROM scrobble_connections c WHERE c.user_id = ${userId} ORDER BY c.service`,
  );
  return rows.map((row): ScrobbleConnection => ({
    service: row.service,
    credentialsEnc: row.credentials_enc,
    username: row.username,
    address: row.address,
    pendingScrobbles: row.pending,
    lastError: row.last_error,
  }));
});

export const listOwnerAddresses = Effect.fn("Scrobble.listOwnerAddresses")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    Schema.Struct({ service: Schema.String, address: Schema.String }),
    yield* sql`
      SELECT c.service, c.address FROM scrobble_connections c JOIN users u ON u.id = c.user_id
      WHERE u.role = 'owner' AND c.address IS NOT NULL ORDER BY c.created_at DESC`,
  );
  return new Map(rows.map((row) => [row.service, row.address]));
});

export const ownerAddress = Effect.fn("Scrobble.ownerAddress")(function* (service: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT c.address FROM scrobble_connections c JOIN users u ON u.id = c.user_id
    WHERE u.role = 'owner' AND c.service = ${service} AND c.address IS NOT NULL
    ORDER BY c.created_at LIMIT 1`;
  const row = yield* decodeRowOption(AddressRow, rows[0]);
  return Option.getOrNull(Option.map(row, (value) => value.address));
});

export const saveScrobbleConnection = Effect.fn("Scrobble.saveConnection")(function* (input: {
  readonly userId: string;
  readonly service: string;
  readonly credentialsEnc: string;
  readonly username: string | null;
  readonly address: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO scrobble_connections (user_id, service, credentials_enc, username, address, created_at)
    VALUES (${input.userId}, ${input.service}, ${input.credentialsEnc}, ${input.username},
      ${input.address}, ${nowIso()})
    ON CONFLICT (user_id, service) DO UPDATE SET
      credentials_enc = excluded.credentials_enc,
      username = excluded.username,
      address = excluded.address`;
  yield* sql`
    UPDATE scrobble_outbox SET next_attempt_at = ${nowIso()}
    WHERE service = ${input.service} AND delivered_at IS NULL
      AND (attempts = 0 OR last_error IS NOT NULL)
      AND play_id IN (SELECT id FROM plays WHERE user_id = ${input.userId})`;
});

export const removeScrobbleConnection = Effect.fn("Scrobble.removeConnection")(function* (input: {
  readonly userId: string;
  readonly service: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const removed = yield* sql`
        DELETE FROM scrobble_connections
        WHERE user_id = ${input.userId} AND service = ${input.service} RETURNING service`;
      if (removed.length === 0) return false;
      yield* sql`
        DELETE FROM scrobble_outbox
        WHERE service = ${input.service} AND delivered_at IS NULL
          AND play_id IN (SELECT id FROM plays WHERE user_id = ${input.userId})`;
      return true;
    }),
  );
});
