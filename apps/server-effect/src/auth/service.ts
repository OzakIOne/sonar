import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { httpError, rateLimited } from "../http/problem.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import * as sessions from "../repositories/sessions.ts";
import { disconnectOtherPlaybackSessions, disconnectPlaybackSession } from "../playback/hub.ts";
import { deleteOtherSessionPlaybackPlayers } from "../repositories/playback-handoff.ts";
import { deleteUserApiTokens } from "../repositories/api-tokens.ts";
import { deleteSubsonicCredential } from "../repositories/subsonic-credentials.ts";
import * as users from "../repositories/users.ts";
import { UNKNOWN_USER_HASH, hashPassword, verifyPassword } from "./password.ts";
import { LoginLimiter } from "./login-limiter.ts";
import { createSessionToken, hashToken } from "./tokens.ts";

export interface PublicUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly role: "owner" | "member";
  readonly createdAt: string;
  readonly lastSeenAt: string | null;
  readonly scrobbling: {
    readonly enabled: boolean;
    readonly lastfmConnected: boolean;
    readonly listenbrainzConnected: boolean;
  };
}

const toPublicUser = (row: users.UserRow): PublicUser => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
  role: row.role,
  createdAt: row.created_at,
  lastSeenAt: row.last_seen_at,
  scrobbling: { enabled: false, lastfmConnected: false, listenbrainzConnected: false },
});

export const validatePassword = (
  password: string,
): Effect.Effect<void, ReturnType<typeof httpError>> =>
  password.length < 1 || password.length > 256
    ? Effect.fail(
        httpError({
          status: 422,
          code: "invalid_body",
          detail: "password must be 1-256 characters",
        }),
      )
    : Effect.void;

export const validateDisplayName = (
  displayName: string,
): Effect.Effect<void, ReturnType<typeof httpError>> =>
  displayName.length < 1 || displayName.length > 128
    ? Effect.fail(
        httpError({
          status: 422,
          code: "invalid_body",
          detail: "displayName must be 1-128 characters",
        }),
      )
    : Effect.void;

export const validateCredentials = (
  username: string,
  password: string,
): Effect.Effect<void, ReturnType<typeof httpError>> => {
  if (username.length < 1 || username.length > 64) {
    return Effect.fail(
      httpError({ status: 422, code: "invalid_body", detail: "username must be 1-64 characters" }),
    );
  }
  if (username.trim() !== username) {
    return Effect.fail(
      httpError({
        status: 422,
        code: "invalid_body",
        detail: "username must not start or end with whitespace",
      }),
    );
  }
  return validatePassword(password);
};

const openSession = (input: {
  readonly userId: string;
  readonly userAgent: string | null;
  readonly ip: string | null;
}) =>
  Effect.gen(function* () {
    const token = createSessionToken();
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .replace(".000Z", "Z");
    yield* sessions.insertSession({
      id: uuidv7(),
      userId: input.userId,
      tokenHash: hashToken(token),
      createdAt,
      expiresAt,
      userAgent: input.userAgent,
      ip: input.ip,
    });
    return { token, expiresAt };
  });

export const getAuthStatus = Effect.fn("Auth.getAuthStatus")(function* (token: string | undefined) {
  const total = yield* users.countUsers;
  if (total === 0) {
    return { setupRequired: true, authenticated: false, user: null };
  }
  if (token === undefined) {
    return { setupRequired: false, authenticated: false, user: null };
  }
  const found = yield* sessions.findSessionWithUser(hashToken(token), nowIso());
  if (Option.isNone(found)) {
    return { setupRequired: false, authenticated: false, user: null };
  }
  return { setupRequired: false, authenticated: true, user: toPublicUser(found.value.user) };
});

export const requireSession = Effect.fn("Auth.requireSession")(function* (
  token: string | undefined,
) {
  if (token === undefined) {
    return yield* Effect.fail(
      httpError({ status: 401, code: "unauthenticated", detail: "Session cookie required" }),
    );
  }
  const tokenHash = hashToken(token);
  const found = yield* sessions.findSessionWithUser(tokenHash, nowIso());
  if (Option.isNone(found)) {
    return yield* Effect.fail(
      httpError({ status: 401, code: "unauthenticated", detail: "Session expired or unknown" }),
    );
  }
  return { user: found.value.user, session: found.value.session, token };
});

const alreadySetup = () =>
  httpError({ status: 409, code: "already_setup", detail: "Owner account already exists" });

export const setupAccount = Effect.fn("Auth.setupAccount")(function* (input: {
  readonly username: string;
  readonly password: string;
  readonly displayName: string | undefined;
  readonly userAgent: string | null;
  readonly ip: string | null;
}) {
  const total = yield* users.countUsers;
  if (total > 0) {
    return yield* Effect.fail(alreadySetup());
  }
  yield* validateCredentials(input.username, input.password);
  const passwordHash = yield* hashPassword(input.password);
  const createdAt = nowIso();
  const id = uuidv7();
  const created = yield* users.insertFirstOwner({
    id,
    username: input.username,
    displayName: input.displayName ?? input.username,
    passwordHash,
    createdAt,
  });
  if (!created) return yield* Effect.fail(alreadySetup());
  const session = yield* openSession({ userId: id, userAgent: input.userAgent, ip: input.ip });
  const record = yield* users.findUserById(id);
  if (Option.isNone(record)) {
    return yield* Effect.fail(
      httpError({ status: 500, code: "internal_error", detail: "User vanished after creation" }),
    );
  }
  return { user: toPublicUser(record.value), token: session.token };
});

export const loginAccount = Effect.fn("Auth.loginAccount")(function* (input: {
  readonly username: string;
  readonly password: string;
  readonly userAgent: string | null;
  readonly ip: string | null;
}) {
  const limiter = yield* LoginLimiter;
  const record = yield* limiter
    .guard({
      attempt: { surface: "web", address: input.ip, username: input.username },
      verify: Effect.gen(function* () {
        const found = yield* users.findUserByUsername(input.username);
        if (Option.isNone(found)) {
          yield* verifyPassword(input.password, UNKNOWN_USER_HASH);
          return Option.none<users.UserRow>();
        }
        const valid = yield* verifyPassword(input.password, found.value.password_hash);
        return valid ? found : Option.none<users.UserRow>();
      }),
    })
    .pipe(
      Effect.catchTag("LoginRateLimited", (limited) =>
        Effect.fail(
          rateLimited({
            detail: "Too many login attempts",
            retryAfterSeconds: limited.retryAfterSeconds,
          }),
        ),
      ),
    );
  if (Option.isNone(record)) {
    return yield* Effect.fail(
      httpError({
        status: 401,
        code: "invalid_credentials",
        detail: "Invalid username or password",
      }),
    );
  }
  const verifiedHash = record.value.password_hash;
  const sql = yield* SqlClient.SqlClient;
  const session = yield* sql.withTransaction(
    Effect.gen(function* () {
      const current = yield* users.findUserById(record.value.id);
      if (Option.isNone(current) || current.value.password_hash !== verifiedHash) {
        return yield* Effect.fail(
          httpError({
            status: 401,
            code: "invalid_credentials",
            detail: "Invalid username or password",
          }),
        );
      }
      yield* users.updateLastSeen(record.value.id, nowIso());
      return yield* openSession({
        userId: record.value.id,
        userAgent: input.userAgent,
        ip: input.ip,
      });
    }),
  );
  return {
    user: toPublicUser({ ...record.value, last_seen_at: nowIso() }),
    token: session.token,
  };
});

export const logoutSession = Effect.fn("Auth.logoutSession")(function* (token: string) {
  const tokenHash = hashToken(token);
  const existing = yield* sessions.findSession(tokenHash, nowIso());
  yield* sessions.deleteSession(tokenHash);
  if (Option.isSome(existing)) {
    disconnectPlaybackSession(existing.value.session_id);
  }
});

export const readMe = Effect.fn("Auth.readMe")(function* (token: string) {
  const context = yield* requireSession(token);
  yield* sessions.touchSession(context.session.session_id, nowIso());
  yield* users.updateLastSeen(context.user.id, nowIso());
  return toPublicUser(context.user);
});

const newPasswordHash = Effect.fn("Auth.newPasswordHash")(function* (input: {
  readonly user: users.UserRow;
  readonly ip: string | null;
  readonly currentPassword: string | undefined;
  readonly newPassword: string | undefined;
}) {
  if (input.newPassword === undefined) return undefined;
  if (input.currentPassword === undefined) {
    return yield* Effect.fail(
      httpError({
        status: 422,
        code: "invalid_body",
        detail: "currentPassword is required to change the password",
      }),
    );
  }
  yield* validatePassword(input.newPassword);
  const currentPassword = input.currentPassword;
  const limiter = yield* LoginLimiter;
  const valid = yield* limiter
    .guard({
      attempt: { surface: "web", address: input.ip, username: input.user.username },
      verify: verifyPassword(currentPassword, input.user.password_hash).pipe(
        Effect.map((matches) => (matches ? Option.some(true) : Option.none<boolean>())),
      ),
    })
    .pipe(
      Effect.catchTag("LoginRateLimited", (limited) =>
        Effect.fail(
          rateLimited({
            detail: "Too many password attempts",
            retryAfterSeconds: limited.retryAfterSeconds,
          }),
        ),
      ),
    );
  if (Option.isNone(valid)) {
    return yield* Effect.fail(
      httpError({
        status: 401,
        code: "invalid_credentials",
        detail: "Current password is invalid",
      }),
    );
  }
  return yield* hashPassword(input.newPassword);
});

export const changeProfile = Effect.fn("Auth.changeProfile")(function* (input: {
  readonly token: string;
  readonly ip: string | null;
  readonly displayName: string | undefined;
  readonly currentPassword: string | undefined;
  readonly newPassword: string | undefined;
}) {
  const context = yield* requireSession(input.token);
  if (input.displayName !== undefined) yield* validateDisplayName(input.displayName);
  const passwordHash = yield* newPasswordHash({
    user: context.user,
    ip: input.ip,
    currentPassword: input.currentPassword,
    newPassword: input.newPassword,
  });
  const userId = context.user.id;
  const keepSessionId = context.session.session_id;
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* requireSession(input.token);
      if (input.displayName !== undefined) {
        yield* users.updateDisplayName(userId, input.displayName);
      }
      if (passwordHash !== undefined) {
        yield* users.updatePasswordHash(userId, passwordHash);
        yield* deleteOtherSessionPlaybackPlayers({ userId, keepSessionId });
        yield* sessions.deleteOtherUserSessions({ userId, keepSessionId });
        yield* deleteSubsonicCredential(userId);
        yield* deleteUserApiTokens(userId);
      }
    }),
  );
  if (passwordHash !== undefined) {
    yield* Effect.sync(() => disconnectOtherPlaybackSessions({ userId, keepSessionId }));
  }
  const record = yield* users.findUserById(userId);
  if (Option.isNone(record)) {
    return yield* Effect.fail(
      httpError({ status: 500, code: "internal_error", detail: "User vanished after update" }),
    );
  }
  return toPublicUser(record.value);
});
