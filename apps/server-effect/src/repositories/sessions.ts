import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import type { UserRow } from "./users.ts";

export interface SessionRow {
  readonly session_id: string;
  readonly user_id: string;
  readonly token_hash: string;
  readonly expires_at: string;
}

export interface SessionWithUser {
  readonly session: SessionRow;
  readonly user: UserRow;
}

interface SessionJoinRow extends SessionRow {
  readonly username: string;
  readonly display_name: string;
  readonly password_hash: string;
  readonly role: "owner" | "member";
  readonly created_at: string;
  readonly last_seen_at: string | null;
}

export const insertSession = (input: {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly userAgent: string | null;
  readonly ip: string | null;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at, user_agent, ip)
      VALUES (${input.id}, ${input.userId}, ${input.tokenHash}, ${input.createdAt}, ${input.createdAt}, ${input.expiresAt}, ${input.userAgent}, ${input.ip})`;
  });

const NEVER = "9999-12-31T23:59:59Z";

interface TokenSession {
  readonly id: string;
  readonly unusedTokenHash: string;
  readonly createdAt: string;
}

export const insertApiTokenSession = Effect.fn("Sessions.insertForApiToken")(function* (
  input: TokenSession,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at)
    SELECT id, user_id, ${input.unusedTokenHash}, ${input.createdAt}, ${input.createdAt},
      COALESCE(expires_at, ${NEVER})
    FROM api_tokens WHERE id = ${input.id}
    ON CONFLICT (id) DO NOTHING`;
});

export const insertServerTokenSession = Effect.fn("Sessions.insertForServerToken")(function* (
  input: TokenSession & { readonly userId: string },
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at)
    VALUES (${input.id}, ${input.userId}, ${input.unusedTokenHash}, ${input.createdAt},
      ${input.createdAt}, ${NEVER})
    ON CONFLICT (id) DO NOTHING`;
});

export const deleteSessionById = Effect.fn("Sessions.deleteById")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM sessions WHERE id = ${id}`;
});

export const findSession = (tokenHash: string, now: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<SessionRow>`
      SELECT id AS session_id, user_id, token_hash, expires_at
      FROM sessions
      WHERE token_hash = ${tokenHash} AND expires_at > ${now}`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findSessionWithUser = (tokenHash: string, now: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<SessionJoinRow>`
      SELECT s.id AS session_id, s.user_id, s.token_hash, s.expires_at,
        u.username, u.display_name, u.password_hash, u.role, u.created_at, u.last_seen_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ${tokenHash} AND s.expires_at > ${now}
      LIMIT 1`;
    const row = rows[0];
    if (row === undefined) return Option.none<SessionWithUser>();
    return Option.some<SessionWithUser>({
      session: {
        session_id: row.session_id,
        user_id: row.user_id,
        token_hash: row.token_hash,
        expires_at: row.expires_at,
      },
      user: {
        id: row.user_id,
        username: row.username,
        display_name: row.display_name,
        password_hash: row.password_hash,
        role: row.role,
        created_at: row.created_at,
        last_seen_at: row.last_seen_at,
      },
    });
  });

export const touchSession = (id: string, lastUsedAt: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE sessions SET last_used_at = ${lastUsedAt} WHERE id = ${id}`;
  });

export const deleteSession = (tokenHash: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM sessions WHERE token_hash = ${tokenHash}`;
  });

export const deleteExpiredSessions = (now: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM sessions WHERE expires_at <= ${now}`;
  });

export const deleteUserSessions = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM sessions WHERE user_id = ${userId}`;
  });

export const deleteOtherUserSessions = (input: {
  readonly userId: string;
  readonly keepSessionId: string | null;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM sessions WHERE user_id = ${input.userId} AND id IS NOT ${input.keepSessionId}`;
  });
