import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { Effect } from "effect";
import { httpError } from "../http/problem.ts";

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const PREFIX = "scrypt";

export const UNKNOWN_USER_HASH =
  "scrypt$c29uYXItc3Vic29uaWMtZHVtbXk=$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scryptCallback(password, salt, KEY_LENGTH, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });

export const hashPassword = (password: string) =>
  Effect.gen(function* () {
    const salt = randomBytes(SALT_LENGTH);
    const hash = yield* Effect.tryPromise({
      try: () => derive(password, salt),
      catch: () =>
        httpError({ status: 500, code: "internal_error", detail: "Password hashing failed" }),
    });
    return `${PREFIX}$${salt.toString("base64")}$${hash.toString("base64")}`;
  });

export const verifyPassword = (password: string, stored: string) =>
  Effect.gen(function* () {
    const [prefix, saltValue, hashValue] = stored.split("$");
    if (prefix !== PREFIX || saltValue === undefined || hashValue === undefined) return false;
    const salt = Buffer.from(saltValue, "base64");
    const expected = Buffer.from(hashValue, "base64");
    const actual = yield* Effect.tryPromise({
      try: () => derive(password, salt),
      catch: () =>
        httpError({ status: 500, code: "internal_error", detail: "Password verification failed" }),
    });
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  });
