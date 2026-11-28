import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { storeCover } from "./service.ts";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("album covers", () => {
  test("reuses the blob when two albums share the same image", async () => {
    const root = await mkdtemp(join(tmpdir(), `sonar-cover-${randomUUID()}-`));
    roots.push(root);
    const filename = join(root, "sonar.db");
    const cacheDir = join(root, "cache");
    const data = new TextEncoder().encode("same-cover-bytes");

    const program = Effect.gen(function* () {
      yield* runMigrations;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
        ('00000000-0000-7000-8000-0000000000a1', 'One', 'One', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
        ('00000000-0000-7000-8000-0000000000a2', 'Two', 'Two', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
      const first = yield* storeCover({
        albumId: "00000000-0000-7000-8000-0000000000a1",
        mime: "image/jpeg",
        data,
        cacheDir,
      });
      const second = yield* storeCover({
        albumId: "00000000-0000-7000-8000-0000000000a2",
        mime: "image/jpeg",
        data,
        cacheDir,
      });
      const covers = yield* sql<{ cover_id: string | null }>`
        SELECT cover_id FROM albums ORDER BY id`;
      return { first, second, covers };
    });

    const result = await Effect.runPromise(
      Effect.provide(program, Layer.mergeAll(databaseLayer({ filename }), NodeFileSystem.layer)),
    );

    expect(Option.isSome(result.first)).toBe(true);
    expect(Option.isSome(result.second)).toBe(true);
    const firstId = Option.isSome(result.first) ? result.first.value.id : "";
    const secondId = Option.isSome(result.second) ? result.second.value.id : "";
    expect(secondId).toBe(firstId);
    expect(result.covers[0]?.cover_id).toBe(firstId);
    expect(result.covers[1]?.cover_id).toBe(firstId);
  });
});
