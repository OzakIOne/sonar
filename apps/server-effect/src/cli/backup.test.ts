import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { backupDatabase } from "./backup.ts";

describe("database backup", () => {
  test("produces a consistent copy with the data", async () => {
    const filename = join(tmpdir(), `sonar-backup-${randomUUID()}.db`);
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          yield* runMigrations;
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
            VALUES ('00000000-0000-7000-8000-000000000001', 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
        }),
        databaseLayer({ filename }),
      ),
    );

    const destination = `${filename}.backup`;
    const result = backupDatabase({ source: filename, destination });
    expect(result.integrity).toBe("ok");
    expect(result.bytes).toBeGreaterThan(0);

    const copy = new DatabaseSync(destination, { readOnly: true });
    try {
      const row = copy.prepare("SELECT COUNT(*) AS total FROM artists").get();
      expect(Number(Object.values(row ?? {})[0] ?? 0)).toBe(1);
    } finally {
      copy.close();
    }

    await rm(filename, { force: true });
    await rm(`${filename}-wal`, { force: true });
    await rm(`${filename}-shm`, { force: true });
    await rm(destination, { force: true });
  });

  test("refuses to overwrite an existing backup", async () => {
    const filename = join(tmpdir(), `sonar-backup-${randomUUID()}.db`);
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    const destination = `${filename}.backup`;
    backupDatabase({ source: filename, destination });
    expect(() => backupDatabase({ source: filename, destination })).toThrow();
    await rm(filename, { force: true });
    await rm(`${filename}-wal`, { force: true });
    await rm(`${filename}-shm`, { force: true });
    await rm(destination, { force: true });
  });
});
