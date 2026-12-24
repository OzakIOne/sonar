import { USER_ROLES, type UserRole } from "@sonar/contract/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";

const UserRowSchema = Schema.Struct({
  id: Schema.String,
  username: Schema.String,
  display_name: Schema.String,
  password_hash: Schema.String,
  role: Schema.Literals(USER_ROLES),
  created_at: Schema.String,
  last_seen_at: Schema.NullOr(Schema.String),
});

export type UserRow = typeof UserRowSchema.Type;

const UserListRowSchema = Schema.Struct({
  id: Schema.String,
  username: Schema.String,
  display_name: Schema.String,
  role: Schema.Literals(USER_ROLES),
  created_at: Schema.String,
  last_seen_at: Schema.NullOr(Schema.String),
  lastfm_connected: Schema.Number,
  lastfm_username: Schema.NullOr(Schema.String),
  listenbrainz_connected: Schema.Number,
  scrobbling_enabled: Schema.Number,
});

export interface ListedUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly createdAt: string;
  readonly lastSeenAt: string | null;
  readonly scrobbling: {
    readonly enabled: boolean;
    readonly lastfmConnected: boolean;
    readonly lastfmUsername: string | null;
    readonly listenbrainzConnected: boolean;
    readonly listenbrainzUsername: null;
  };
}

const selectUser = `
  SELECT id, username, display_name, password_hash, role, created_at, last_seen_at
  FROM users`;

export const countUsers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM users`;
  return rows[0]?.total ?? 0;
});

export const insertUser = (input: {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly passwordHash: string;
  readonly role: UserRole;
  readonly createdAt: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO users (id, username, display_name, password_hash, role, created_at)
      VALUES (${input.id}, ${input.username}, ${input.displayName}, ${input.passwordHash}, ${input.role}, ${input.createdAt})`;
  });

export const insertFirstOwner = (input: {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly passwordHash: string;
  readonly createdAt: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      INSERT INTO users (id, username, display_name, password_hash, role, created_at)
      SELECT ${input.id}, ${input.username}, ${input.displayName}, ${input.passwordHash}, 'owner', ${input.createdAt}
      WHERE NOT EXISTS (SELECT 1 FROM users)
      RETURNING id`;
    return rows.length === 1;
  });

export const findUserByUsername = (username: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`${sql.literal(selectUser)} WHERE username = ${username} COLLATE NOCASE`;
    return yield* decodeRowOption(UserRowSchema, rows[0]);
  });

export const findUserById = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`${sql.literal(selectUser)} WHERE id = ${id}`;
    return yield* decodeRowOption(UserRowSchema, rows[0]);
  });

export const findOwner = Effect.fn("Users.findOwner")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`${sql.literal(selectUser)}
    WHERE role = 'owner' ORDER BY created_at, id LIMIT 1`;
  return yield* decodeRowOption(UserRowSchema, rows[0]);
});

export const updateLastSeen = (id: string, lastSeenAt: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE users SET last_seen_at = ${lastSeenAt} WHERE id = ${id}`;
  });

export const updateDisplayName = (id: string, displayName: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE users SET display_name = ${displayName} WHERE id = ${id}`;
  });

export const updatePasswordHash = (id: string, passwordHash: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE users SET password_hash = ${passwordHash} WHERE id = ${id}`;
  });

const selectListedUser = `
  SELECT u.id, u.username, u.display_name, u.role, u.created_at, u.last_seen_at,
    CASE WHEN s.lastfm_session_enc IS NULL THEN 0 ELSE 1 END AS lastfm_connected,
    s.lastfm_username AS lastfm_username,
    CASE WHEN s.listenbrainz_token_enc IS NULL THEN 0 ELSE 1 END AS listenbrainz_connected,
    CASE WHEN COALESCE(s.scrobble_lastfm, 0) = 1 OR COALESCE(s.scrobble_listenbrainz, 0) = 1
         THEN 1 ELSE 0 END AS scrobbling_enabled
  FROM users u LEFT JOIN user_settings s ON s.user_id = u.id`;

const toListedUser = (row: typeof UserListRowSchema.Type): ListedUser => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
  role: row.role,
  createdAt: row.created_at,
  lastSeenAt: row.last_seen_at,
  scrobbling: {
    enabled: row.scrobbling_enabled === 1,
    lastfmConnected: row.lastfm_connected === 1,
    lastfmUsername: row.lastfm_username,
    listenbrainzConnected: row.listenbrainz_connected === 1,
    listenbrainzUsername: null,
  },
});

export const listUsers = (input: { readonly limit: number; readonly offset: number }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rawRows = yield* sql`${sql.literal(selectListedUser)}
      ORDER BY u.created_at, u.id
      LIMIT ${input.limit} OFFSET ${input.offset}`;
    const rows = yield* decodeRows(UserListRowSchema, rawRows);
    const total = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM users`;
    return { items: rows.map(toListedUser), total: total[0]?.total ?? 0 };
  });

export const findListedUser = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`${sql.literal(selectListedUser)} WHERE u.id = ${id}`;
    const row = yield* decodeRowOption(UserListRowSchema, rows[0]);
    return Option.map(row, toListedUser);
  });

export const insertMemberIfAvailable = (input: {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly passwordHash: string;
  readonly createdAt: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const inserted = yield* sql<{ id: string }>`
      INSERT INTO users (id, username, display_name, password_hash, role, created_at)
      VALUES (${input.id}, ${input.username}, ${input.displayName}, ${input.passwordHash}, 'member', ${input.createdAt})
      ON CONFLICT (username) DO NOTHING
      RETURNING id`;
    return inserted.length === 1;
  });

export const deleteMember = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM users WHERE id = ${id} AND role = 'member'`;
  });
