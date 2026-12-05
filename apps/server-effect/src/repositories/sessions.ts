import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

export interface SessionRow {
  readonly session_id: string;
  readonly user_id: string;
  readonly token_hash: string;
  readonly expires_at: string;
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

export const findSession = (tokenHash: string, now: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<SessionRow>`
      SELECT id AS session_id, user_id, token_hash, expires_at
      FROM sessions
      WHERE token_hash = ${tokenHash} AND expires_at > ${now}`;
    return Option.fromUndefinedOr(rows[0]);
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
  readonly keepSessionId: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM sessions WHERE user_id = ${input.userId} AND id <> ${input.keepSessionId}`;
  });
