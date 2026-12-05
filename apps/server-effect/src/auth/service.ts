import { Clock, Effect, Option } from "effect";
import { httpError } from "../http/problem.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import * as sessions from "../repositories/sessions.ts";
import { disconnectPlaybackSession } from "../playback/hub.ts";
import * as users from "../repositories/users.ts";
import { UNKNOWN_USER_HASH, hashPassword, verifyPassword } from "./password.ts";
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

export const toPublicUser = (row: users.UserRow): PublicUser => ({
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
    ? Effect.fail(httpError(422, "invalid_body", "password must be 1-256 characters"))
    : Effect.void;

export const validateDisplayName = (
  displayName: string,
): Effect.Effect<void, ReturnType<typeof httpError>> =>
  displayName.length < 1 || displayName.length > 128
    ? Effect.fail(httpError(422, "invalid_body", "displayName must be 1-128 characters"))
    : Effect.void;

export const validateCredentials = (
  username: string,
  password: string,
): Effect.Effect<void, ReturnType<typeof httpError>> => {
  if (username.length < 1 || username.length > 64) {
    return Effect.fail(httpError(422, "invalid_body", "username must be 1-64 characters"));
  }
  if (username.trim() !== username) {
    return Effect.fail(
      httpError(422, "invalid_body", "username must not start or end with whitespace"),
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
  const session = yield* sessions.findSession(hashToken(token), nowIso());
  if (Option.isNone(session)) {
    return { setupRequired: false, authenticated: false, user: null };
  }
  const record = yield* users.findUserById(session.value.user_id);
  if (Option.isNone(record)) {
    return { setupRequired: false, authenticated: false, user: null };
  }
  return { setupRequired: false, authenticated: true, user: toPublicUser(record.value) };
});

export const requireSession = Effect.fn("Auth.requireSession")(function* (
  token: string | undefined,
) {
  if (token === undefined) {
    return yield* Effect.fail(httpError(401, "unauthenticated", "Session cookie required"));
  }
  const tokenHash = hashToken(token);
  const session = yield* sessions.findSession(tokenHash, nowIso());
  if (Option.isNone(session)) {
    return yield* Effect.fail(httpError(401, "unauthenticated", "Session expired or unknown"));
  }
  const record = yield* users.findUserById(session.value.user_id);
  if (Option.isNone(record)) {
    return yield* Effect.fail(httpError(401, "unauthenticated", "Unknown user"));
  }
  return { user: record.value, session: session.value, token };
});

export const setupAccount = Effect.fn("Auth.setupAccount")(function* (input: {
  readonly username: string;
  readonly password: string;
  readonly displayName: string | undefined;
  readonly userAgent: string | null;
  readonly ip: string | null;
}) {
  const total = yield* users.countUsers;
  if (total > 0) {
    return yield* Effect.fail(httpError(409, "already_setup", "Owner account already exists"));
  }
  yield* validateCredentials(input.username, input.password);
  const passwordHash = yield* hashPassword(input.password);
  const createdAt = nowIso();
  const id = uuidv7();
  yield* users.insertUser({
    id,
    username: input.username,
    displayName: input.displayName ?? input.username,
    passwordHash,
    role: "owner",
    createdAt,
  });
  const session = yield* openSession({ userId: id, userAgent: input.userAgent, ip: input.ip });
  const record = yield* users.findUserById(id);
  if (Option.isNone(record)) {
    return yield* Effect.fail(httpError(500, "internal_error", "User vanished after creation"));
  }
  return { user: toPublicUser(record.value), token: session.token };
});

const attempts = new Map<string, ReadonlyArray<number>>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const MAX_KEYS = 1000;

const evictOldest = (): void => {
  if (attempts.size <= MAX_KEYS) return;
  const oldest = [...attempts.entries()].sort((left, right) => {
    if (left[1].length !== right[1].length) return left[1].length - right[1].length;
    const leftLast = left[1].at(-1) ?? 0;
    const rightLast = right[1].at(-1) ?? 0;
    return leftLast - rightLast;
  });
  for (const [key] of oldest.slice(0, attempts.size - MAX_KEYS)) attempts.delete(key);
};

export const isRateLimited = (key: string, now: number): boolean => {
  const existing = attempts.get(key);
  if (existing === undefined) return false;
  const recent = existing.filter((at) => now - at < WINDOW_MS);
  if (recent.length === 0) {
    attempts.delete(key);
    return false;
  }
  attempts.set(key, recent);
  return recent.length >= MAX_ATTEMPTS;
};

export const recordAuthFailure = (key: string, now: number): void => {
  attempts.set(key, [...(attempts.get(key) ?? []), now]);
  evictOldest();
};

export const clearAuthFailures = (key: string): void => {
  attempts.delete(key);
};

export const resetLoginAttempts = (): void => {
  attempts.clear();
};

export const loginAccount = Effect.fn("Auth.loginAccount")(function* (input: {
  readonly username: string;
  readonly password: string;
  readonly userAgent: string | null;
  readonly ip: string | null;
}) {
  const key = `${input.ip ?? "unknown"}:${input.username.toLowerCase()}`;
  const now = yield* Clock.currentTimeMillis;
  if (isRateLimited(key, now)) {
    return yield* Effect.fail(httpError(429, "rate_limited", "Too many login attempts"));
  }
  const record = yield* users.findUserByUsername(input.username);
  if (Option.isNone(record)) {
    yield* verifyPassword(input.password, UNKNOWN_USER_HASH);
    recordAuthFailure(key, now);
    return yield* Effect.fail(
      httpError(401, "invalid_credentials", "Invalid username or password"),
    );
  }
  const valid = yield* verifyPassword(input.password, record.value.password_hash);
  if (!valid) {
    recordAuthFailure(key, now);
    return yield* Effect.fail(
      httpError(401, "invalid_credentials", "Invalid username or password"),
    );
  }
  clearAuthFailures(key);
  yield* users.updateLastSeen(record.value.id, nowIso());
  const session = yield* openSession({
    userId: record.value.id,
    userAgent: input.userAgent,
    ip: input.ip,
  });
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

export const changeProfile = Effect.fn("Auth.changeProfile")(function* (input: {
  readonly token: string;
  readonly displayName: string | undefined;
  readonly currentPassword: string | undefined;
  readonly newPassword: string | undefined;
}) {
  const context = yield* requireSession(input.token);
  if (input.newPassword !== undefined) {
    if (input.currentPassword === undefined) {
      return yield* Effect.fail(
        httpError(422, "invalid_body", "currentPassword is required to change the password"),
      );
    }
    yield* validatePassword(input.newPassword);
    const valid = yield* verifyPassword(input.currentPassword, context.user.password_hash);
    if (!valid) {
      return yield* Effect.fail(
        httpError(401, "invalid_credentials", "Current password is invalid"),
      );
    }
    const passwordHash = yield* hashPassword(input.newPassword);
    yield* users.updatePasswordHash(context.user.id, passwordHash);
  }
  if (input.displayName !== undefined) {
    yield* validateDisplayName(input.displayName);
    yield* users.updateDisplayName(context.user.id, input.displayName);
  }
  const record = yield* users.findUserById(context.user.id);
  if (Option.isNone(record)) {
    return yield* Effect.fail(httpError(500, "internal_error", "User vanished after update"));
  }
  return toPublicUser(record.value);
});
