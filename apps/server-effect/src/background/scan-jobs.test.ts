import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Deferred, Effect, Fiber, Option } from "effect";
import { SqlClient } from "effect/sql";
import { expect, test } from "vitest";
import { runMigrations } from "../db/migrate.ts";
import { appServicesLayer } from "../http/app.ts";
import { claimScanJob } from "../repositories/jobs.ts";
import { BackgroundRuntime } from "./runtime.ts";

test("only one scan starts when requests were waiting for the database together", async () => {
  const root = await mkdtemp(join(tmpdir(), "sonar-scan-jobs-"));
  const program = Effect.gen(function* () {
    yield* runMigrations;
    const background = yield* BackgroundRuntime;
    const opened = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    yield* background.spawn(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        sql.withTransaction(
          Effect.andThen(Deferred.succeed(opened, undefined), Deferred.await(release)),
        ),
      ),
    );
    yield* Deferred.await(opened);
    const requests = yield* Effect.forEach([1, 2, 3], () =>
      Effect.forkChild(claimScanJob, { startImmediately: true }),
    );
    yield* Deferred.succeed(release, undefined);
    const claims = yield* Effect.forEach(requests, Fiber.join);
    return claims.filter(Option.isSome).length;
  });
  const started = await Effect.runPromise(
    Effect.provide(
      program,
      appServicesLayer({ filename: join(root, "sonar.db"), secret: "test-secret" }),
    ),
  );
  expect(started).toBe(1);
  await rm(root, { recursive: true, force: true });
});
