import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "./database.ts";

const readPragmas = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const foreignKeys = yield* sql<{ readonly foreign_keys: number }>`PRAGMA foreign_keys`;
  const synchronous = yield* sql<{ readonly synchronous: number }>`PRAGMA synchronous`;
  const busyTimeout = yield* sql<{ readonly timeout: number }>`PRAGMA busy_timeout`;
  const journalMode = yield* sql<{ readonly journal_mode: string }>`PRAGMA journal_mode`;
  return {
    foreignKeys: foreignKeys[0]?.foreign_keys,
    synchronous: synchronous[0]?.synchronous,
    busyTimeout: busyTimeout[0]?.timeout,
    journalMode: journalMode[0]?.journal_mode,
  };
});

describe("database connection", () => {
  let filename = "";

  afterEach(async () => {
    for (const suffix of ["", "-wal", "-shm"]) await rm(`${filename}${suffix}`, { force: true });
  });

  test("applies every pragma of the WAL configuration on a file database", async () => {
    filename = join(tmpdir(), `sonar-pragmas-${randomUUID()}.db`);
    const pragmas = await Effect.runPromise(
      Effect.provide(readPragmas, databaseLayer({ filename })),
    );
    expect(pragmas).toEqual({
      foreignKeys: 1,
      synchronous: 1,
      busyTimeout: 5000,
      journalMode: "wal",
    });
  });
});
