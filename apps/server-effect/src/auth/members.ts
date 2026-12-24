import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import { disconnectPlaybackUser } from "../playback/hub.ts";
import { deleteUserPlaybackPlayers } from "../repositories/playback-handoff.ts";
import { insertSecurityEvent, type SecurityActor } from "../repositories/security-events.ts";
import * as sessions from "../repositories/sessions.ts";
import { deleteUserApiTokens } from "../repositories/api-tokens.ts";
import { deleteSubsonicCredential } from "../repositories/subsonic-credentials.ts";
import * as users from "../repositories/users.ts";
import { hashPassword } from "./password.ts";
import { validateCredentials, validateDisplayName, validatePassword } from "./service.ts";

const requireMember = Effect.fn("Members.requireMember")(function* (userId: string) {
  const record = yield* users.findUserById(userId);
  if (Option.isNone(record)) {
    return yield* Effect.fail(
      httpError({ status: 404, code: "user_not_found", detail: "Unknown account" }),
    );
  }
  if (record.value.role !== "member") {
    return yield* Effect.fail(
      httpError({
        status: 409,
        code: "owner_protected",
        detail: "The owner account is not managed by this route",
      }),
    );
  }
  return record.value;
});

const readListedUser = Effect.fn("Members.readListedUser")(function* (userId: string) {
  const listed = yield* users.findListedUser(userId);
  if (Option.isNone(listed)) {
    return yield* Effect.fail(
      httpError({ status: 500, code: "internal_error", detail: "Account vanished after write" }),
    );
  }
  return listed.value;
});

export const listAccounts = Effect.fn("Members.list")(function* (page: {
  readonly limit: number;
  readonly offset: number;
}) {
  const listed = yield* users.listUsers(page);
  return { items: listed.items, total: listed.total, limit: page.limit, offset: page.offset };
});

export const createMember = Effect.fn("Members.create")(function* (input: {
  readonly ownerId: string;
  readonly actor: SecurityActor;
  readonly username: string;
  readonly password: string;
  readonly displayName: string | undefined;
}) {
  yield* validateCredentials(input.username, input.password);
  if (input.displayName !== undefined) yield* validateDisplayName(input.displayName);
  const passwordHash = yield* hashPassword(input.password);
  const id = uuidv7();
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const inserted = yield* users.insertMemberIfAvailable({
        id,
        username: input.username,
        displayName: input.displayName ?? input.username,
        passwordHash,
        createdAt: nowIso(),
      });
      if (!inserted) {
        return yield* Effect.fail(
          httpError({ status: 409, code: "username_taken", detail: "Username is already used" }),
        );
      }
      yield* insertSecurityEvent({
        userId: input.ownerId,
        kind: "account_created",
        actor: input.actor,
        subject: input.username,
      });
    }),
  );
  return yield* readListedUser(id);
});

export const updateMember = Effect.fn("Members.update")(function* (input: {
  readonly ownerId: string;
  readonly actor: SecurityActor;
  readonly userId: string;
  readonly displayName: string | undefined;
  readonly password: string | undefined;
}) {
  if (input.displayName === undefined && input.password === undefined) {
    return yield* Effect.fail(
      httpError({
        status: 422,
        code: "invalid_body",
        detail: "displayName or password is required",
      }),
    );
  }
  if (input.displayName !== undefined) yield* validateDisplayName(input.displayName);
  const passwordHash =
    input.password === undefined
      ? undefined
      : yield* validatePassword(input.password).pipe(Effect.andThen(hashPassword(input.password)));
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const member = yield* requireMember(input.userId);
      if (input.displayName !== undefined) {
        yield* users.updateDisplayName(input.userId, input.displayName);
      }
      if (passwordHash !== undefined) {
        yield* users.updatePasswordHash(input.userId, passwordHash);
        yield* deleteUserPlaybackPlayers(input.userId);
        yield* sessions.deleteUserSessions(input.userId);
        yield* deleteSubsonicCredential(input.userId);
        yield* deleteUserApiTokens(input.userId);
        yield* Effect.forEach(
          [input.ownerId, input.userId],
          (userId) =>
            insertSecurityEvent({
              userId,
              kind: "account_password_reset",
              actor: input.actor,
              subject: member.username,
            }),
          { discard: true },
        );
      }
    }),
  );
  if (passwordHash !== undefined) yield* Effect.sync(() => disconnectPlaybackUser(input.userId));
  return yield* readListedUser(input.userId);
});

export const deleteMember = Effect.fn("Members.delete")(function* (input: {
  readonly ownerId: string;
  readonly actor: SecurityActor;
  readonly userId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const member = yield* requireMember(input.userId);
      yield* users.deleteMember(input.userId);
      yield* insertSecurityEvent({
        userId: input.ownerId,
        kind: "account_deleted",
        actor: input.actor,
        subject: member.username,
      });
    }),
  );
  yield* Effect.sync(() => disconnectPlaybackUser(input.userId));
});
