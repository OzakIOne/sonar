import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Deferred, Effect, Fiber } from "effect";
import { SqlClient } from "effect/sql";
import { expect, test } from "vitest";
import { runMigrations } from "../db/migrate.ts";
import { appServicesLayer } from "../http/app.ts";
import { BackgroundRuntime } from "./runtime.ts";

const insertArtist = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO artists (id, name, sort_name, added_at, updated_at)
      VALUES (${id}, ${id}, ${id}, '2026-01-01', '2026-01-01')`;
  });

test("a request can write while a background task holds a transaction", async () => {
  const root = await mkdtemp(join(tmpdir(), "sonar-background-"));
  const program = Effect.gen(function* () {
    yield* runMigrations;
    const sql = yield* SqlClient.SqlClient;
    const background = yield* BackgroundRuntime;
    const opened = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    yield* background.spawn(
      Effect.gen(function* () {
        const backgroundSql = yield* SqlClient.SqlClient;
        yield* backgroundSql.withTransaction(
          Effect.gen(function* () {
            yield* insertArtist("background");
            yield* Deferred.succeed(opened, undefined);
            yield* Deferred.await(release);
          }),
        );
      }),
    );
    yield* Deferred.await(opened);
    const request = yield* Effect.forkChild(insertArtist("request"), { startImmediately: true });
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(request);
    return yield* sql<{ id: string }>`SELECT id FROM artists ORDER BY id`;
  });
  const artists = await Effect.runPromise(
    Effect.provide(
      program,
      appServicesLayer({ filename: join(root, "sonar.db"), secret: "test-secret" }),
    ),
  );
  expect(artists).toEqual([{ id: "background" }, { id: "request" }]);
  await rm(root, { recursive: true, force: true });
});
