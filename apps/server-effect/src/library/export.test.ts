import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { exportLibrary } from "./export.ts";

const seed = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
      VALUES ('00000000-0000-7000-8000-000000000001', 'owner', 'owner', 'x', 'owner', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000020', 'Nuit Blanche', 'Nuit Blanche', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, isrc, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000100', 'Nuit Blanche', '00000000-0000-7000-8000-000000000020', 1000, '/tmp/e1.flac', 'flac', 'FR123', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000010', 0, 'primary')`;
    yield* sql`INSERT INTO tags (id, facet_id, slug, name, created_at) VALUES
      ('00000000-0000-7000-8000-000000000201', 'fct_genre', 'rap', 'Rap', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000202', 'fct_genre', 'rap-fr', 'Rap FR', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tag_aliases (tag_id, alias, created_at) VALUES
      ('00000000-0000-7000-8000-000000000202', 'rapfrancais', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tag_parents (child_id, parent_id) VALUES
      ('00000000-0000-7000-8000-000000000202', '00000000-0000-7000-8000-000000000201')`;
    yield* sql`INSERT INTO track_tags (track_id, tag_id, source, confidence, created_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000202', 'manual', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO album_tags (album_id, tag_id, source, confidence, created_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000020', '00000000-0000-7000-8000-000000000201', 'auto', 0.9, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO playlists (id, owner_id, name, description, mode, frozen, sort_hint, created_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000300', '00000000-0000-7000-8000-000000000001', 'Rap FR soirée', 'test',
       'manual', 0, 'manual', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO playlist_items (playlist_id, track_id, position, origin, added_by, added_at) VALUES
      ('00000000-0000-7000-8000-000000000300', '00000000-0000-7000-8000-000000000100', 0, 'manual',
       '00000000-0000-7000-8000-000000000001', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO saved_views (id, owner_id, name, query, sort, created_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000400', '00000000-0000-7000-8000-000000000001',
       'Soirée', 'genre:rap-fr', '-addedAt', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
  });

describe("library export", () => {
  test("exports tags, assertions, playlists and views without losing provenance", async () => {
    const filename = join(tmpdir(), `sonar-export-${randomUUID()}.db`);
    const payload = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          yield* runMigrations;
          yield* seed();
          return yield* exportLibrary();
        }),
        databaseLayer({ filename }),
      ),
    );

    expect(payload.version).toBe(1);
    expect(payload.tags).toHaveLength(2);
    const rapFr = payload.tags.find((tag) => tag.slug === "rap-fr");
    expect(rapFr?.aliases).toEqual(["rapfrancais"]);
    expect(rapFr?.parents).toEqual([{ facet: "genre", slug: "rap" }]);
    expect(payload.tracks).toHaveLength(1);
    expect(payload.tracks[0]?.isrc).toBe("FR123");
    expect(payload.assertions).toHaveLength(2);
    const trackAssertion = payload.assertions.find(
      (assertion) => assertion.target.type === "track",
    );
    expect(trackAssertion?.source).toBe("manual");
    const albumAssertion = payload.assertions.find(
      (assertion) => assertion.target.type === "album",
    );
    expect(albumAssertion).toMatchObject({ source: "auto", confidence: 0.9 });
    expect(payload.playlists[0]).toMatchObject({ name: "Rap FR soirée", mode: "manual" });
    expect(payload.playlists[0]?.items[0]?.track.title).toBe("Nuit Blanche");
    expect(payload.views[0]).toMatchObject({ name: "Soirée", query: "genre:rap-fr" });

    await rm(filename, { force: true });
    await rm(`${filename}-wal`, { force: true });
    await rm(`${filename}-shm`, { force: true });
  });
});
