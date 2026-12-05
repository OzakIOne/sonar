import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Result } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import {
  isRateLimited,
  loginAccount,
  recordAuthFailure,
  resetLoginAttempts,
  setupAccount,
} from "./service.ts";

describe("auth rate limiter (TestClock)", () => {
  let dbPath = "";

  afterEach(async () => {
    resetLoginAttempts();
    if (dbPath !== "") {
      await rm(dbPath, { force: true });
      await rm(`${dbPath}-wal`, { force: true });
      await rm(`${dbPath}-shm`, { force: true });
      dbPath = "";
    }
  });

  test("blocks after 10 failed logins and recovers after the 15-minute window using TestClock", async () => {
    dbPath = join(tmpdir(), `sonar-ratelimit-${randomUUID()}.db`);
    const layer = Layer.mergeAll(databaseLayer({ filename: dbPath }), TestClock.layer());

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        yield* setupAccount({
          username: "owner",
          password: "correct-password-123",
          displayName: "Owner",
          userAgent: null,
          ip: "127.0.0.1",
        });

        for (let attempt = 0; attempt < 10; attempt += 1) {
          const failed = yield* Effect.result(
            loginAccount({
              username: "owner",
              password: "wrong-password",
              userAgent: null,
              ip: "10.0.0.1",
            }),
          );
          expect(Result.isFailure(failed)).toBe(true);
        }

        const blocked = yield* Effect.result(
          loginAccount({
            username: "owner",
            password: "correct-password-123",
            userAgent: null,
            ip: "10.0.0.1",
          }),
        );
        expect(Result.isFailure(blocked)).toBe(true);
        if (Result.isFailure(blocked)) {
          expect(blocked.failure._tag).toBe("HttpError");
          if (blocked.failure._tag === "HttpError") {
            expect(blocked.failure.status).toBe(429);
            expect(blocked.failure.code).toBe("rate_limited");
          }
        }

        yield* TestClock.adjust("16 minutes");

        const recovered = yield* loginAccount({
          username: "owner",
          password: "correct-password-123",
          userAgent: null,
          ip: "10.0.0.1",
        });
        expect(recovered.user.username).toBe("owner");
      }).pipe(Effect.provide(layer)),
    );
  });
  test("keeps a nearly blocked key when a flood of one-shot keys overflows the table", () => {
    const now = 1_000_000;
    for (const attempt of Array.from({ length: 9 }, (_, index) => index)) {
      recordAuthFailure("victim", now + attempt);
    }
    for (const index of Array.from({ length: 1200 }, (_, value) => value)) {
      recordAuthFailure(`flood-${index}`, now + 100 + index);
    }
    recordAuthFailure("victim", now + 5000);
    expect(isRateLimited("victim", now + 5001)).toBe(true);
  });
});
