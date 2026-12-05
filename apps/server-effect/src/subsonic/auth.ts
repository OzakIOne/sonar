import { createHash } from "node:crypto";
import { Clock, Effect, Option } from "effect";
import { verifyPassword } from "../auth/password.ts";
import { clearAuthFailures, isRateLimited, recordAuthFailure } from "../auth/service.ts";
import * as users from "../repositories/users.ts";
import { secretsMatch, subsonicPasswordOf, userIdForApiKey } from "./credentials.ts";
import { SubsonicErrorCode, subsonicError, type SubsonicParams } from "./model.ts";

const HEX_PATTERN = /^(?:[0-9a-f]{2})+$/i;
const UNKNOWN_USER_HASH =
  "scrypt$c29uYXItc3Vic29uaWMtZHVtbXk=$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

const plainPassword = (raw: string): string | null => {
  if (!raw.startsWith("enc:")) return raw;
  const hex = raw.slice(4);
  return HEX_PATTERN.test(hex) ? Buffer.from(hex, "hex").toString("utf8") : null;
};

const tooManyAttempts = () =>
  subsonicError(SubsonicErrorCode.wrongCredentials, "Too many failed attempts");

const withRateLimit = <A, E, R, F>(
  key: string,
  verify: Effect.Effect<Option.Option<A>, E, R>,
  onFailure: () => Effect.Effect<never, F>,
) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (isRateLimited(key, now)) return yield* tooManyAttempts();
    const verified = yield* verify;
    if (Option.isNone(verified)) {
      recordAuthFailure(key, now);
      return yield* onFailure();
    }
    clearAuthFailures(key);
    return verified.value;
  });

const findUser = (userId: Option.Option<string>) =>
  Option.isNone(userId) ? Effect.succeed(Option.none()) : users.findUserById(userId.value);

const verifySecret = (input: {
  readonly user: users.UserRow;
  readonly secret: string;
  readonly params: SubsonicParams;
}) =>
  Effect.gen(function* () {
    const subsonicPassword = yield* subsonicPasswordOf({
      userId: input.user.id,
      secret: input.secret,
    });
    const token = input.params.first("t");
    const salt = input.params.first("s") ?? "";
    if (token !== undefined) {
      if (Option.isNone(subsonicPassword)) return false;
      const expected = createHash("md5")
        .update(subsonicPassword.value + salt)
        .digest("hex");
      return secretsMatch(expected, token.toLowerCase());
    }
    const password = plainPassword(input.params.first("p") ?? "");
    if (password === null || password.length === 0) return false;
    if (Option.isSome(subsonicPassword) && secretsMatch(subsonicPassword.value, password)) {
      return true;
    }
    return yield* verifyPassword(password, input.user.password_hash);
  });

export const authenticateSubsonic = Effect.fn("Subsonic.authenticate")(function* (input: {
  readonly params: SubsonicParams;
  readonly ip: string | null;
  readonly secret: string;
}) {
  const params = input.params;
  const ip = input.ip ?? "unknown";
  const apiKey = params.first("apiKey");
  const username = params.first("u");
  const token = params.first("t");
  const password = params.first("p");
  if (apiKey !== undefined) {
    if (username !== undefined || token !== undefined || password !== undefined) {
      return yield* subsonicError(
        SubsonicErrorCode.conflictingAuthentication,
        "Multiple conflicting authentication mechanisms provided",
      );
    }
    const user = yield* userIdForApiKey({ apiKey, secret: input.secret }).pipe(
      Effect.flatMap(findUser),
    );
    if (Option.isNone(user)) {
      return yield* subsonicError(SubsonicErrorCode.invalidApiKey, "Invalid API key");
    }
    return user.value;
  }
  if (username === undefined || username.length === 0) {
    return yield* subsonicError(
      SubsonicErrorCode.missingParameter,
      "Required parameter is missing: u",
    );
  }
  if (token !== undefined && password !== undefined) {
    return yield* subsonicError(
      SubsonicErrorCode.conflictingAuthentication,
      "Multiple conflicting authentication mechanisms provided",
    );
  }
  if (token === undefined && password === undefined) {
    return yield* subsonicError(
      SubsonicErrorCode.missingParameter,
      "Required parameter is missing: p or t",
    );
  }
  const salt = params.first("s");
  if (token !== undefined && (salt === undefined || salt.length === 0)) {
    return yield* subsonicError(
      SubsonicErrorCode.missingParameter,
      "Required parameter is missing: s",
    );
  }
  return yield* withRateLimit(
    `subsonic:${ip}:${username.toLowerCase()}`,
    Effect.gen(function* () {
      const user = yield* users.findUserByUsername(username);
      if (Option.isNone(user)) {
        if (password !== undefined) yield* verifyPassword(password, UNKNOWN_USER_HASH);
        return Option.none<users.UserRow>();
      }
      const valid = yield* verifySecret({ user: user.value, secret: input.secret, params });
      return valid ? user : Option.none<users.UserRow>();
    }),
    () => subsonicError(SubsonicErrorCode.wrongCredentials, "Wrong username or password"),
  );
});
