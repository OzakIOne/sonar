import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { replaceManualPlaylistItems } from "./subsonic.ts";

const at = "2025-01-01T00:00:00Z";

const seed = Effect.gen(function* () {
  yield* runMigrations;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at) VALUES
    ('owner', 'owner', 'Owner', 'hash', 'owner', ${at}), ('other', 'other', 'Other', 'hash', 'member', ${at})`;
  yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES ('album', 'A', 'A', ${at}, ${at})`;
  yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, added_at, updated_at) VALUES
    ('t1', 'One', 'album', 1000, '/1.flac', 'flac', ${at}, ${at}),
    ('t2', 'Two', 'album', 1000, '/2.flac', 'flac', ${at}, ${at}),
    ('t3', 'Three', 'album', 1000, '/3.flac', 'flac', ${at}, ${at})`;
  yield* sql`INSERT INTO playlists (id, owner_id, name, mode, created_at, updated_at) VALUES
    ('list', 'owner', 'List', 'manual', ${at}, ${at})`;
  yield* sql`INSERT INTO playlist_items (playlist_id, track_id, position, origin, added_by, added_at) VALUES
    ('list', 't1', 0, 'manual', 'owner', ${at}), ('list', 't2', 1, 'manual', 'owner', ${at})`;
  return sql;
});

const items = (sql: SqlClient.SqlClient) =>
  sql<{ track_id: string; position: number; added_at: string }>`
    SELECT track_id, position, added_at FROM playlist_items WHERE playlist_id = 'list' ORDER BY position`;

describe("replaceManualPlaylistItems", () => {
  test("keeps the metadata of retained items and ignores other owners", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* seed;
        yield* replaceManualPlaylistItems({ ownerId: "other", playlistId: "list", trackIds: [] });
        const untouched = yield* items(sql);
        yield* replaceManualPlaylistItems({
          ownerId: "owner",
          playlistId: "list",
          trackIds: ["t2", "t3"],
        });
        return { untouched, replaced: yield* items(sql) };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result.untouched.map((item) => item.track_id)).toEqual(["t1", "t2"]);
    expect(result.replaced.map((item) => [item.track_id, item.position])).toEqual([
      ["t2", 0],
      ["t3", 1],
    ]);
    expect(result.replaced[0]?.added_at).toBe(at);
    expect(result.replaced[1]?.added_at).not.toBe(at);
  });
});
