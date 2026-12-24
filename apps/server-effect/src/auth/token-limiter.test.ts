import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clock, Context, Effect, Layer, Result } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { withAppServices } from "../http/app.ts";
import {
  asRecordOrEmpty,
  csrfOf,
  jsonRequest,
  readJsonObject,
  sessionCookie,
} from "../http/test-helpers.ts";
import { TokenLimiter } from "./token-limiter.ts";
import { HttpRouter } from "effect/http";

const SERVER_TOKEN = "limiter-server-token-0123456789abcdef";
const TRACKS = "/api/v1/tracks";
const TOKENS = "/api/v1/settings/api-tokens";

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

const withHttp = <A, E>(
  body: (input: {
    readonly send: (request: Request) => Effect.Effect<Response>;
    readonly clock: TestClock.TestClock;
  }) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const directory = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "sonar-token-limiter-"))),
        (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
      );
      const filename = join(directory, "sonar.db");
      yield* Effect.promise(() =>
        Promise.all(
          ["library", "inbox", "cache"].map((name) =>
            mkdir(join(directory, name), { recursive: true }),
          ),
        ),
      );
      yield* Effect.provide(runMigrations, databaseLayer({ filename }));
      const clock = yield* TestClock.make();
      const web = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(
            withAppServices({
              filename,
              secret: "test-secret",
              config: {
                apiToken: SERVER_TOKEN,
                libraryDir: join(directory, "library"),
                inboxDir: join(directory, "inbox"),
                cacheDir: join(directory, "cache"),
              },
            }),
            {
              disableLogger: true,
              middleware: (effect) => Effect.provideService(effect, Clock.Clock, clock),
            },
          ),
        ),
        (handler) => Effect.promise(() => handler.dispose()),
      );
      const send = (request: Request) => Effect.promise(() => web.handler(request));
      return yield* body({ send, clock });
    }),
  );

const setupOwner = (send: (request: Request) => Effect.Effect<Response>) =>
  Effect.gen(function* () {
    const response = yield* send(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    expect(response.status).toBe(201);
    const body = asRecordOrEmpty(yield* Effect.promise(() => response.json()));
    return { cookie: sessionCookie(response), csrf: csrfOf(body) } satisfies Session;
  });

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const sendBearer = (input: {
  readonly send: (request: Request) => Effect.Effect<Response>;
  readonly token: string;
  readonly path?: string;
  readonly cookie?: string;
}) =>
  input.send(
    jsonRequest("GET", input.path ?? TRACKS, {
      headers: bearer(input.token),
      ...(input.cookie === undefined ? {} : { cookie: input.cookie }),
    }),
  );

const recordDistinct = (input: {
  readonly send: (request: Request) => Effect.Effect<Response>;
  readonly scheme: string;
  readonly count: number;
  readonly from?: number;
  readonly path?: string;
}) =>
  Effect.forEach(
    Array.from({ length: input.count }, (_, index) => (input.from ?? 0) + index),
    (index) =>
      input
        .send(
          jsonRequest("GET", input.path ?? TRACKS, {
            headers: bearer(`${input.scheme}-${index}-0123456789abcdef`),
          }),
        )
        .pipe(Effect.map((response) => response.status)),
    { concurrency: 1 },
  );

describe("token limiter over HTTP with TestClock", () => {
  test("blocks after 20 distinct wrong tokens, spares sessions and ends after 15 minutes", () =>
    Effect.runPromise(
      withHttp(({ send, clock }) =>
        Effect.gen(function* () {
          const owner = yield* setupOwner(send);
          const wrong = yield* recordDistinct({
            send,
            scheme: "sonar_pat_wrong",
            count: 20,
          });
          expect(wrong).toEqual(Array.from({ length: 20 }, () => 401));

          const blocked = yield* sendBearer({ send, token: SERVER_TOKEN });
          expect(blocked.status).toBe(429);
          expect(blocked.headers.get("retry-after")).toBe("900");
          const blockedBody = yield* Effect.promise(() => readJsonObject(blocked));
          expect(blockedBody).toMatchObject({ code: "rate_limited" });

          const sessionOnly = yield* send(jsonRequest("GET", TRACKS, { cookie: owner.cookie }));
          expect(sessionOnly.status).toBe(200);

          yield* clock.adjust("15 minutes");
          const afterWindow = yield* sendBearer({ send, token: SERVER_TOKEN });
          expect(afterWindow.status).toBe(200);
        }),
      ),
    ));

  test("repeating the same wrong token counts once and never extends the block", () =>
    Effect.runPromise(
      withHttp(({ send, clock }) =>
        Effect.gen(function* () {
          yield* setupOwner(send);
          const first = yield* sendBearer({ send, token: "sonar_pat_repeated" });
          expect(first.status).toBe(401);
          yield* clock.adjust("10 minutes");
          const repeated = yield* Effect.forEach(
            Array.from({ length: 100 }, () => 0),
            () =>
              sendBearer({ send, token: "sonar_pat_repeated" }).pipe(Effect.map((r) => r.status)),
            { concurrency: 10 },
          );
          expect(repeated.every((status) => status === 401)).toBe(true);

          const others = yield* recordDistinct({
            send,
            scheme: "sonar_pat_other",
            count: 19,
          });
          expect(others.every((status) => status === 401)).toBe(true);
          const blocked = yield* sendBearer({ send, token: SERVER_TOKEN });
          expect(blocked.status).toBe(429);
          expect(blocked.headers.get("retry-after")).toBe("300");

          yield* clock.adjust("5 minutes");
          yield* clock.adjust("1 millis");
          const ended = yield* sendBearer({ send, token: SERVER_TOKEN });
          expect(ended.status).toBe(200);
        }),
      ),
    ));

  test("counts wrong server keys and federation tokens, not a bearer beside a valid session", () =>
    Effect.runPromise(
      withHttp(({ send }) =>
        Effect.gen(function* () {
          const owner = yield* setupOwner(send);
          const besideSession = yield* send(
            jsonRequest("GET", TRACKS, {
              cookie: owner.cookie,
              headers: bearer("wrong-server-key-beside-session"),
            }),
          );
          expect(besideSession.status).toBe(200);

          const wrongKeys = yield* recordDistinct({
            send,
            scheme: "wrong-server-key",
            count: 20,
          });
          expect(wrongKeys.every((status) => status === 401)).toBe(true);
          const blocked = yield* sendBearer({ send, token: SERVER_TOKEN });
          expect(blocked.status).toBe(429);
          const sessionOnly = yield* send(jsonRequest("GET", TRACKS, { cookie: owner.cookie }));
          expect(sessionOnly.status).toBe(200);
        }),
      ),
    ));

  test("counts wrong federation tokens on the federation catalog", () =>
    Effect.runPromise(
      withHttp(({ send }) =>
        Effect.gen(function* () {
          yield* setupOwner(send);
          const wrong = yield* recordDistinct({
            send,
            scheme: "wrong-federation",
            count: 20,
            path: "/api/v1/federation/catalog",
          });
          expect(wrong.every((status) => status === 401)).toBe(true);
          const blocked = yield* sendBearer({ send, token: SERVER_TOKEN });
          expect(blocked.status).toBe(429);
        }),
      ),
    ));

  test("a known token refused for its scope is not counted and a disabled key is not counted", () =>
    Effect.runPromise(
      withHttp(({ send }) =>
        Effect.gen(function* () {
          const owner = yield* setupOwner(send);
          const created = yield* send(
            jsonRequest("POST", TOKENS, {
              cookie: owner.cookie,
              csrf: owner.csrf,
              body: { name: "read", scope: "read", expiresInDays: null },
            }),
          );
          expect(created.status).toBe(201);
          const createdBody = yield* Effect.promise(() => readJsonObject(created));
          const token = String(createdBody["token"]);

          const refused = yield* Effect.forEach(
            Array.from({ length: 25 }, () => 0),
            () =>
              send(
                jsonRequest("POST", "/api/v1/playlists", {
                  headers: bearer(token),
                  body: { name: "Matin", mode: "manual" },
                }),
              ).pipe(Effect.map((response) => response.status)),
            { concurrency: 4 },
          );
          expect(refused.every((status) => status === 403)).toBe(true);
          expect((yield* sendBearer({ send, token })).status).toBe(200);

          const off = yield* send(
            jsonRequest("PUT", "/api/v1/settings/server-key", {
              cookie: owner.cookie,
              csrf: owner.csrf,
              body: { access: "off" },
            }),
          );
          expect(off.status).toBe(200);
          const disabled = yield* Effect.forEach(
            Array.from({ length: 25 }, () => 0),
            () => sendBearer({ send, token: SERVER_TOKEN }).pipe(Effect.map((r) => r.status)),
            { concurrency: 4 },
          );
          expect(disabled.every((status) => status === 401)).toBe(true);
        }),
      ),
    ));

  test("a concurrent burst of distinct wrong tokens blocks the address", () =>
    Effect.runPromise(
      withHttp(({ send }) =>
        Effect.gen(function* () {
          yield* setupOwner(send);
          const statuses = yield* Effect.forEach(
            Array.from({ length: 25 }, (_, index) => index),
            (index) =>
              sendBearer({ send, token: `sonar_pat_burst-${index}` }).pipe(
                Effect.map((response) => response.status),
              ),
            { concurrency: "unbounded" },
          );
          expect(statuses.every((status) => status === 401 || status === 429)).toBe(true);
          expect((yield* sendBearer({ send, token: SERVER_TOKEN })).status).toBe(429);
        }),
      ),
    ));
});

const withService = <A, E>(effect: Effect.Effect<A, E, TokenLimiter | TestClock.TestClock>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(Layer.merge(TokenLimiter.layer, TestClock.layer()))),
  );

type TokenLimiterShape = Context.Service.Shape<typeof TokenLimiter>;

const failMany = (input: {
  readonly limiter: TokenLimiterShape;
  readonly address: string;
  readonly prefix: string;
  readonly count: number;
}) =>
  Effect.forEach(
    Array.from({ length: input.count }, (_, index) => index),
    (index) =>
      input.limiter.recordFailure({
        address: input.address,
        token: `${input.prefix}-${index}`,
      }),
    { concurrency: 1 },
  );

describe("token limiter service", () => {
  test("counts an IPv6 client per /64", () =>
    withService(
      Effect.gen(function* () {
        const limiter = yield* TokenLimiter;
        yield* failMany({
          limiter,
          address: "2001:db8:0:1::1",
          prefix: "ipv6",
          count: 20,
        });
        const samePrefix = yield* Effect.result(
          limiter.assertAllowed({ address: "2001:db8:0:1:ffff::9" }),
        );
        expect(Result.isFailure(samePrefix)).toBe(true);
        const otherPrefix = yield* Effect.result(
          limiter.assertAllowed({ address: "2001:db8:0:2::1" }),
        );
        expect(Result.isSuccess(otherPrefix)).toBe(true);
      }),
    ));

  test("keeps a nearly blocked address when the table overflows 1000 addresses", () =>
    withService(
      Effect.gen(function* () {
        const limiter = yield* TokenLimiter;
        yield* failMany({
          limiter,
          address: "198.51.100.1",
          prefix: "victim",
          count: 19,
        });
        yield* Effect.forEach(
          Array.from({ length: 1100 }, (_, index) => index),
          (index) =>
            limiter.recordFailure({
              address: `203.0.${Math.floor(index / 250)}.${(index % 250) + 1}`,
              token: `flood-${index}`,
            }),
          { concurrency: 4 },
        );
        yield* failMany({
          limiter,
          address: "198.51.100.1",
          prefix: "victim-last",
          count: 1,
        });
        const blocked = yield* Effect.result(limiter.assertAllowed({ address: "198.51.100.1" }));
        expect(Result.isFailure(blocked)).toBe(true);
      }),
    ));

  test("concurrent failures stay distinct and capped per address", () =>
    withService(
      Effect.gen(function* () {
        const limiter = yield* TokenLimiter;
        yield* Effect.forEach(
          Array.from({ length: 30 }, (_, index) => index),
          (index) =>
            limiter.recordFailure({
              address: "192.0.2.10",
              token: `parallel-${index}`,
            }),
          { concurrency: "unbounded" },
        );
        expect(
          Result.isFailure(yield* Effect.result(limiter.assertAllowed({ address: "192.0.2.10" }))),
        ).toBe(true);

        yield* Effect.forEach(
          Array.from({ length: 100 }, () => 0),
          () =>
            limiter.recordFailure({
              address: "192.0.2.11",
              token: "same-token",
            }),
          { concurrency: "unbounded" },
        );
        expect(
          Result.isSuccess(yield* Effect.result(limiter.assertAllowed({ address: "192.0.2.11" }))),
        ).toBe(true);
      }),
    ));
});
