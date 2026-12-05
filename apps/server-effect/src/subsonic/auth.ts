import { createHash } from "node:crypto";
import { Effect, Option } from "effect";
import { UNKNOWN_USER_HASH, verifyPassword } from "../auth/password.ts";
import { LoginLimiter } from "../auth/login-limiter.ts";
import * as users from "../repositories/users.ts";
import { secretsMatch, subsonicPasswordOf, userIdForApiKey } from "./credentials.ts";
import { SubsonicErrorCode, subsonicError, type SubsonicParams } from "./model.ts";

const HEX_PATTERN = /^(?:[0-9a-f]{2})+$/i;
const MAX_USERNAME_LENGTH = 64;
const MAX_PASSWORD_LENGTH = 256;

const isPlausiblePassword = (password: string | null): password is string =>
  password !== null && password.length > 0 && password.length <= MAX_PASSWORD_LENGTH;

const plainPassword = (raw: string): string | null => {
  if (!raw.startsWith("enc:")) return raw;
  const hex = raw.slice(4);
  return HEX_PATTERN.test(hex) ? Buffer.from(hex, "hex").toString("utf8") : null;
};

const tooManyAttempts = () =>
  subsonicError(SubsonicErrorCode.wrongCredentials, "Too many failed attempts");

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
    if (!isPlausiblePassword(password)) return false;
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
  if (username.length > MAX_USERNAME_LENGTH) {
    return yield* subsonicError(SubsonicErrorCode.wrongCredentials, "Wrong username or password");
  }
  const limiter = yield* LoginLimiter;
  const user = yield* limiter
    .guard({
      attempt: { surface: "subsonic", address: input.ip, username },
      verify: Effect.gen(function* () {
        const found = yield* users.findUserByUsername(username);
        if (Option.isNone(found)) {
          const candidate = password === undefined ? null : plainPassword(password);
          if (isPlausiblePassword(candidate)) {
            yield* verifyPassword(candidate, UNKNOWN_USER_HASH);
          }
          return Option.none<users.UserRow>();
        }
        const valid = yield* verifySecret({ user: found.value, secret: input.secret, params });
        return valid ? found : Option.none<users.UserRow>();
      }),
    })
    .pipe(Effect.catchTag("LoginRateLimited", tooManyAttempts));
  if (Option.isNone(user)) {
    return yield* subsonicError(SubsonicErrorCode.wrongCredentials, "Wrong username or password");
  }
  return user.value;
});
