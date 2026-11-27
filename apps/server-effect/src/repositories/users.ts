import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

export interface UserRow {
  readonly id: string;
  readonly username: string;
  readonly display_name: string;
  readonly password_hash: string;
  readonly role: "owner" | "member";
  readonly created_at: string;
  readonly last_seen_at: string | null;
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
  readonly role: "owner" | "member";
  readonly createdAt: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO users (id, username, display_name, password_hash, role, created_at)
      VALUES (${input.id}, ${input.username}, ${input.displayName}, ${input.passwordHash}, ${input.role}, ${input.createdAt})`;
  });

export const findUserByUsername = (username: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows =
      yield* sql<UserRow>`${sql.literal(selectUser)} WHERE username = ${username} COLLATE NOCASE`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findUserById = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<UserRow>`${sql.literal(selectUser)} WHERE id = ${id}`;
    return Option.fromUndefinedOr(rows[0]);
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
