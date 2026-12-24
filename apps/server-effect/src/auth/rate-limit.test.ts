import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Option, Result } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { authenticateSubsonic } from "../subsonic/auth.ts";
import { makeSubsonicParams } from "../subsonic/model.ts";
import { LoginLimiter } from "./login-limiter.ts";
import { loginAccount, setupAccount } from "./service.ts";

const OWNER_PASSWORD = "correct-password-123";

const attempt = (input: {
  readonly username: string;
  readonly password: string;
  readonly ip: string;
}) =>
  Effect.result(loginAccount({ ...input, userAgent: null })).pipe(
    Effect.map((result) =>
      Result.isSuccess(result)
        ? 200
        : result.failure._tag === "HttpError"
          ? result.failure.status
          : result.failure._tag,
    ),
  );

const failSprayed = (input: {
  readonly count: number;
  readonly ip: string;
  readonly from: number;
}) =>
  Effect.forEach(
    Array.from({ length: input.count }, (_, index) => input.from + index),
    (index) => attempt({ username: `sprayed-${index}`, password: "Summer2026!", ip: input.ip }),
    { concurrency: 4 },
  );

describe("auth rate limiter (TestClock)", () => {
  let dbPath = "";

  afterEach(async () => {
    if (dbPath !== "") {
      for (const suffix of ["", "-wal", "-shm"]) await rm(`${dbPath}${suffix}`, { force: true });
      dbPath = "";
    }
  });

  const testLayer = (filename: string) =>
    Layer.mergeAll(databaseLayer({ filename }), LoginLimiter.layer, TestClock.layer());

  const run = <A, E>(
    body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof testLayer>>>,
  ): Promise<A> => {
    dbPath = join(tmpdir(), `sonar-ratelimit-${randomUUID()}.db`);
    return Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        yield* setupAccount({
          username: "owner",
          password: OWNER_PASSWORD,
          displayName: "Owner",
          userAgent: null,
          ip: "127.0.0.1",
        });
        return yield* body;
      }).pipe(Effect.provide(testLayer(dbPath))),
    );
  };

  test("blocks after 10 failed logins and recovers after the 15-minute window using TestClock", () =>
    run(
      Effect.gen(function* () {
        for (let index = 0; index < 10; index += 1) {
          expect(yield* attempt({ username: "owner", password: "wrong", ip: "10.0.0.1" })).toBe(
            401,
          );
        }
        expect(
          yield* attempt({ username: "OWNER", password: OWNER_PASSWORD, ip: "10.0.0.1" }),
        ).toBe(429);
        yield* TestClock.adjust("16 minutes");
        expect(
          yield* attempt({ username: "owner", password: OWNER_PASSWORD, ip: "10.0.0.1" }),
        ).toBe(200);
      }),
    ));

  test("spraying one password over many usernames from one address hits the address limit", () =>
    run(
      Effect.gen(function* () {
        const sprayed = yield* failSprayed({ count: 30, ip: "10.0.0.66", from: 0 });
        expect(sprayed.every((status) => status === 401)).toBe(true);
        expect(
          yield* attempt({ username: "sprayed-new", password: "Summer2026!", ip: "10.0.0.66" }),
        ).toBe(429);
        expect(
          yield* attempt({ username: "owner", password: OWNER_PASSWORD, ip: "10.0.0.66" }),
        ).toBe(429);
        expect(
          yield* attempt({ username: "owner", password: OWNER_PASSWORD, ip: "10.0.0.7" }),
        ).toBe(200);
        yield* TestClock.adjust("16 minutes");
        expect(
          yield* attempt({ username: "owner", password: OWNER_PASSWORD, ip: "10.0.0.66" }),
        ).toBe(200);
      }),
    ));

  test("a success clears only the account bucket and never counts against the address", () =>
    run(
      Effect.gen(function* () {
        for (let index = 0; index < 9; index += 1) {
          yield* attempt({ username: "owner", password: "wrong", ip: "10.0.0.8" });
        }
        expect(
          yield* attempt({ username: "owner", password: OWNER_PASSWORD, ip: "10.0.0.8" }),
        ).toBe(200);
        yield* failSprayed({ count: 20, ip: "10.0.0.8", from: 0 });
        expect(
          yield* attempt({ username: "owner", password: OWNER_PASSWORD, ip: "10.0.0.8" }),
        ).toBe(200);
        expect(yield* attempt({ username: "owner", password: "wrong", ip: "10.0.0.8" })).toBe(401);
        expect(
          yield* attempt({ username: "owner", password: OWNER_PASSWORD, ip: "10.0.0.8" }),
        ).toBe(429);
      }),
    ));

  test("changing address inside one IPv6 /64 does not reset the account limit", () =>
    run(
      Effect.gen(function* () {
        const limiter = yield* LoginLimiter;
        const fail = (host: number) =>
          Effect.result(
            limiter.guard({
              attempt: { surface: "web", address: `2001:db8:1:2::${host}`, username: "owner" },
              verify: Effect.succeed(Option.none<true>()),
            }),
          );
        const allowed = yield* Effect.forEach([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], fail);
        expect(allowed.every(Result.isSuccess)).toBe(true);
        expect(Result.isFailure(yield* fail(11))).toBe(true);
      }),
    ));

  test("Subsonic shares the address bucket with the web login", () =>
    run(
      Effect.gen(function* () {
        yield* failSprayed({ count: 30, ip: "10.0.0.9", from: 0 });
        const blocked = yield* Effect.flip(
          authenticateSubsonic({
            params: makeSubsonicParams(new URLSearchParams({ u: "owner", p: OWNER_PASSWORD })),
            ip: "10.0.0.9",
            secret: "test-secret",
          }),
        );
        expect(blocked).toMatchObject({
          _tag: "SubsonicError",
          code: 40,
          message: "Too many failed attempts",
        });
        const allowed = yield* authenticateSubsonic({
          params: makeSubsonicParams(new URLSearchParams({ u: "owner", p: OWNER_PASSWORD })),
          ip: "10.0.0.10",
          secret: "test-secret",
        });
        expect(allowed.username).toBe("owner");
      }),
    ));

  test("a concurrent burst cannot exceed the account limit", () =>
    run(
      Effect.gen(function* () {
        const limiter = yield* LoginLimiter;
        const outcomes = yield* Effect.forEach(
          Array.from({ length: 50 }, (_, index) => index),
          () =>
            limiter
              .guard({
                attempt: { surface: "web", address: "10.0.0.11", username: "owner" },
                verify: Effect.yieldNow.pipe(Effect.as(Option.none<string>())),
              })
              .pipe(
                Effect.as("failed"),
                Effect.catchTag("LoginRateLimited", () => Effect.succeed("blocked")),
              ),
          { concurrency: "unbounded" },
        );
        expect(outcomes.filter((outcome) => outcome === "failed")).toHaveLength(10);
      }),
    ));

  test("a concurrent burst of valid attempts waits instead of being blocked", () =>
    run(
      Effect.gen(function* () {
        const limiter = yield* LoginLimiter;
        const outcomes = yield* Effect.forEach(
          Array.from({ length: 50 }, (_, index) => index),
          () =>
            limiter
              .guard({
                attempt: { surface: "subsonic", address: "10.0.0.13", username: "owner" },
                verify: Effect.yieldNow.pipe(Effect.as(Option.some("owner"))),
              })
              .pipe(
                Effect.as("verified"),
                Effect.catchTag("LoginRateLimited", () => Effect.succeed("blocked")),
              ),
          { concurrency: "unbounded" },
        );
        expect(outcomes.every((outcome) => outcome === "verified")).toBe(true);
        const parallel = yield* Effect.forEach(
          Array.from({ length: 12 }, (_, index) => index),
          () =>
            authenticateSubsonic({
              params: makeSubsonicParams(new URLSearchParams({ u: "owner", p: OWNER_PASSWORD })),
              ip: "10.0.0.14",
              secret: "test-secret",
            }),
          { concurrency: "unbounded" },
        );
        expect(parallel.map((user) => user.username)).toEqual(Array(12).fill("owner"));
      }),
    ));

  test("Subsonic refuses an oversized username without counting it", () =>
    run(
      Effect.gen(function* () {
        for (let index = 0; index < 40; index += 1) {
          const refused = yield* Effect.flip(
            authenticateSubsonic({
              params: makeSubsonicParams(
                new URLSearchParams({ u: `${index}${"u".repeat(10_000)}`, p: "wrong" }),
              ),
              ip: "10.0.0.16",
              secret: "test-secret",
            }),
          );
          expect(refused).toMatchObject({ code: 40, message: "Wrong username or password" });
        }
        const allowed = yield* authenticateSubsonic({
          params: makeSubsonicParams(new URLSearchParams({ u: "owner", p: OWNER_PASSWORD })),
          ip: "10.0.0.16",
          secret: "test-secret",
        });
        expect(allowed.username).toBe("owner");
      }),
    ));

  test("an interrupted verification still counts as a failure", () =>
    run(
      Effect.gen(function* () {
        const limiter = yield* LoginLimiter;
        for (let index = 0; index < 10; index += 1) {
          yield* limiter
            .guard({
              attempt: { surface: "web", address: "10.0.0.15", username: "owner" },
              verify: Effect.interrupt,
            })
            .pipe(Effect.exit);
        }
        expect(
          yield* attempt({ username: "owner", password: OWNER_PASSWORD, ip: "10.0.0.15" }),
        ).toBe(429);
      }),
    ));

  test("keeps a nearly blocked key when a flood of one-shot keys overflows the table", () =>
    run(
      Effect.gen(function* () {
        const limiter = yield* LoginLimiter;
        const fail = (input: { readonly address: string; readonly username: string }) =>
          limiter
            .guard({
              attempt: { surface: "web", ...input },
              verify: Effect.succeed(Option.none<string>()),
            })
            .pipe(Effect.result);
        for (let index = 0; index < 9; index += 1) {
          yield* fail({ address: "10.0.0.12", username: "victim" });
          yield* TestClock.adjust("1 millis");
        }
        for (let index = 0; index < 1200; index += 1) {
          yield* fail({ address: `10.1.${Math.floor(index / 250)}.${index % 250}`, username: "x" });
        }
        yield* fail({ address: "10.0.0.12", username: "victim" });
        const blocked = yield* fail({ address: "10.0.0.12", username: "victim" });
        expect(Result.isFailure(blocked)).toBe(true);
      }),
    ));
});
