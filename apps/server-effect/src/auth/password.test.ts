import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { UNKNOWN_USER_HASH, hashPassword, verifyPassword } from "./password.ts";

const shapeOf = (stored: string) => {
  const [prefix, , key] = stored.split("$");
  return { prefix, keyBytes: Buffer.from(key ?? "", "base64").length };
};

describe("password hashing", () => {
  test("the unknown-account hash costs a full scrypt derivation and never matches", async () => {
    const real = await Effect.runPromise(hashPassword("correct horse"));
    expect(shapeOf(UNKNOWN_USER_HASH)).toEqual(shapeOf(real));
    for (const candidate of ["", "correct horse", "x".repeat(256)]) {
      expect(await Effect.runPromise(verifyPassword(candidate, UNKNOWN_USER_HASH))).toBe(false);
    }
  });
});
