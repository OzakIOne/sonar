import { describe, expect, test } from "vitest";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { databaseLayer } from "./database.ts";
import { runMigrations } from "./migrate.ts";

const program = Effect.gen(function* () {
  const applied = yield* runMigrations;
  const sql = yield* SqlClient.SqlClient;
  const facets = yield* sql<{ key: string }>`SELECT key FROM facets ORDER BY key`;
  const foreignKeys = yield* sql<{ foreign_keys: number }>`PRAGMA foreign_keys`;
  const tables = yield* sql<{ name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`;
  return { applied, facets, foreignKeys, tables };
});

describe("initial migration", () => {
  test("applies once on a fresh in-memory database", async () => {
    const result = await Effect.runPromise(
      Effect.provide(program, databaseLayer({ filename: ":memory:" })),
    );

    expect(result.applied.map(([id, name]) => [id, name])).toEqual([
      [1, "initial_schema"],
      [2, "lidarr_provider"],
    ]);
    expect(result.facets.map((facet) => facet.key)).toEqual([
      "bpm",
      "contexte",
      "custom",
      "energie",
      "epoque",
      "genre",
      "langue",
      "mood",
      "version",
    ]);
    expect(result.foreignKeys[0]?.foreign_keys).toBe(1);
    expect(result.tables.map((table) => table.name)).toEqual(
      expect.arrayContaining(["tracks", "playlists", "tag_parents", "effect_sql_migrations"]),
    );
  });
});
