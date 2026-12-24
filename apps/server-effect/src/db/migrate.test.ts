import { describe, expect, test } from "vitest";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { databaseLayer } from "./database.ts";
import { runMigrations } from "./migrate.ts";
import { migrations } from "./migrations.ts";
import { rollbackLatestMigration } from "./rollback.ts";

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
  test("new migrations always number above the published ones", () => {
    const published = [1, 2, 3, 4, 5, 6, 8, 9];
    const ids = Object.keys(migrations).map((key) => Number(key.split("_")[0]));
    expect(ids.slice(0, published.length)).toEqual(published);
    expect(ids.slice(published.length).every((id) => id > Math.max(...published))).toBe(true);
  });

  test("applies once on a fresh in-memory database", async () => {
    const result = await Effect.runPromise(
      Effect.provide(program, databaseLayer({ filename: ":memory:" })),
    );

    expect(result.applied.map(([id, name]) => [id, name])).toEqual([
      [1, "initial_schema"],
      [2, "lidarr_provider"],
      [3, "track_favorites"],
      [4, "track_loudness"],
      [5, "share_links"],
      [6, "playback_handoff"],
      [8, "social_rooms"],
      [9, "subsonic_credentials"],
      [10, "subsonic_state"],
      [11, "performance_indexes"],
      [12, "artist_follows"],
      [13, "playlist_folders"],
      [14, "videos"],
      [15, "search_index"],
      [16, "server_settings"],
      [17, "user_theme"],
      [18, "user_locale"],
      [19, "listenbrainz_username"],
      [20, "federation"],
      [21, "scrobble_connections"],
      [22, "musicbrainz_releases"],
      [23, "api_tokens"],
      [24, "full_api_tokens"],
      [25, "token_security"],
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
      expect.arrayContaining([
        "tracks",
        "playlists",
        "tag_parents",
        "effect_sql_migrations",
        "track_favorites",
        "artist_follows",
      ]),
    );
  });

  test("adds favorites on upgrade without rewriting saved expressions", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DROP TABLE track_favorites`;
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id >= 3`;
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES ('owner', 'owner', 'Owner', 'hash', 'owner', '2026-01-01T00:00:00Z')`;
        yield* sql`INSERT INTO saved_views (id, owner_id, name, query, created_at, updated_at)
          VALUES ('view', 'owner', 'Downloaded', 'special:downloaded', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
        yield* sql`INSERT INTO playlists (id, owner_id, name, mode, rule, created_at, updated_at)
          VALUES ('playlist', 'owner', 'Online', 'auto', '-special:downloaded', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
        const applied = yield* runMigrations;
        const views = yield* sql<{ query: string }>`SELECT query FROM saved_views`;
        const playlists = yield* sql<{ rule: string }>`SELECT rule FROM playlists`;
        const favorites = yield* sql`SELECT * FROM track_favorites`;
        return { applied, views, playlists, favorites };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result.applied).toEqual([
      [3, "track_favorites"],
      [4, "track_loudness"],
      [5, "share_links"],
      [6, "playback_handoff"],
      [8, "social_rooms"],
      [9, "subsonic_credentials"],
      [10, "subsonic_state"],
      [11, "performance_indexes"],
      [12, "artist_follows"],
      [13, "playlist_folders"],
      [14, "videos"],
      [15, "search_index"],
      [16, "server_settings"],
      [17, "user_theme"],
      [18, "user_locale"],
      [19, "listenbrainz_username"],
      [20, "federation"],
      [21, "scrobble_connections"],
      [22, "musicbrainz_releases"],
      [23, "api_tokens"],
      [24, "full_api_tokens"],
      [25, "token_security"],
    ]);
    expect(result.views).toEqual([{ query: "special:downloaded" }]);
    expect(result.playlists).toEqual([{ rule: "-special:downloaded" }]);
    expect(result.favorites).toEqual([]);
  });

  test("adds loudness columns on upgrade without losing tracks", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        yield* sql.unsafe("DROP INDEX IF EXISTS tracks_loudness_pending");
        yield* sql.unsafe("ALTER TABLE tracks DROP COLUMN loudness_lufs");
        yield* sql.unsafe("ALTER TABLE tracks DROP COLUMN loudness_peak_db");
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id >= 4`;
        const applied = yield* runMigrations;
        const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('tracks')`;
        return { applied, columns: columns.map((column) => column.name) };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result.applied).toEqual([
      [4, "track_loudness"],
      [5, "share_links"],
      [6, "playback_handoff"],
      [8, "social_rooms"],
      [9, "subsonic_credentials"],
      [10, "subsonic_state"],
      [11, "performance_indexes"],
      [12, "artist_follows"],
      [13, "playlist_folders"],
      [14, "videos"],
      [15, "search_index"],
      [16, "server_settings"],
      [17, "user_theme"],
      [18, "user_locale"],
      [19, "listenbrainz_username"],
      [20, "federation"],
      [21, "scrobble_connections"],
      [22, "musicbrainz_releases"],
      [23, "api_tokens"],
      [24, "full_api_tokens"],
      [25, "token_security"],
    ]);
    expect(result.columns).toEqual(expect.arrayContaining(["loudness_lufs", "loudness_peak_db"]));
  });

  test("adds the social tables to a populated P4 database without touching existing rows", async () => {
    const socialTables = [
      "social_room_edit_keys",
      "social_room_invitations",
      "social_room_queue_entries",
      "social_rooms",
      "taste_blend_consents",
      "taste_blends",
    ];
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        for (const table of socialTables) yield* sql.unsafe(`DROP TABLE ${table}`);
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id >= 8`;
        const at = "2026-01-01T00:00:00Z";
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES ('owner', 'owner', 'Owner', 'hash', 'owner', ${at})`;
        yield* sql`INSERT INTO tracks (id, title, duration_ms, path, format, added_at, updated_at)
          VALUES ('track', 'Track', 1000, '/lib/track.flac', 'flac', ${at}, ${at})`;
        yield* sql`INSERT INTO track_favorites (user_id, track_id, created_at) VALUES ('owner', 'track', ${at})`;
        yield* sql`INSERT INTO playlists (id, owner_id, name, mode, created_at, updated_at)
          VALUES ('playlist', 'owner', 'Mine', 'manual', ${at}, ${at})`;
        const before = yield* sql`SELECT
          (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM track_favorites) AS favorites,
          (SELECT COUNT(*) FROM playlists) AS playlists`;
        const applied = yield* runMigrations;
        const again = yield* runMigrations;
        const after = yield* sql`SELECT
          (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM track_favorites) AS favorites,
          (SELECT COUNT(*) FROM playlists) AS playlists`;
        const tables = yield* sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'social_%' OR name LIKE 'taste_%')
          ORDER BY name`;
        return { applied, again, before, after, tables: tables.map((table) => table.name) };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result.applied).toEqual([
      [8, "social_rooms"],
      [9, "subsonic_credentials"],
      [10, "subsonic_state"],
      [11, "performance_indexes"],
      [12, "artist_follows"],
      [13, "playlist_folders"],
      [14, "videos"],
      [15, "search_index"],
      [16, "server_settings"],
      [17, "user_theme"],
      [18, "user_locale"],
      [19, "listenbrainz_username"],
      [20, "federation"],
      [21, "scrobble_connections"],
      [22, "musicbrainz_releases"],
      [23, "api_tokens"],
      [24, "full_api_tokens"],
      [25, "token_security"],
    ]);
    expect(result.again).toEqual([]);
    expect(result.after).toEqual(result.before);
    expect(result.tables).toEqual(socialTables);
  });

  test("the social migration can run twice without failing", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        yield* migrations["8_social_rooms"];
        yield* migrations["8_social_rooms"];
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'social_rooms'`;
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result).toEqual([{ name: "social_rooms" }]);
  });

  test("adds subsonic state tables on a populated database and runs twice without failing", async () => {
    const stateTables = [
      "album_ratings",
      "album_stars",
      "artist_ratings",
      "artist_stars",
      "bookmarks",
      "internet_radio_stations",
      "play_queue_entries",
      "play_queues",
      "track_ratings",
    ];
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        for (const table of [...stateTables].reverse()) {
          yield* sql.unsafe(`DROP TABLE ${table}`);
        }
        yield* sql.unsafe("ALTER TABLE share_links DROP COLUMN description");
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id >= 10`;
        const at = "2026-01-01T00:00:00Z";
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES ('owner', 'owner', 'Owner', 'hash', 'owner', ${at})`;
        yield* sql`INSERT INTO share_links (id, token, created_by, target_type, target_id, created_at)
          VALUES ('share', 'tok', 'owner', 'track', 'track', ${at})`;
        const applied = yield* runMigrations;
        yield* migrations["10_subsonic_state"];
        const shareColumns = yield* sql<{ name: string }>`
          SELECT name FROM pragma_table_info('share_links')`;
        const shares = yield* sql<{ id: string; description: string | null }>`
          SELECT id, description FROM share_links`;
        const tables = yield* sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table'
            AND name IN (SELECT value FROM json_each(${JSON.stringify(stateTables)}))
          ORDER BY name`;
        return {
          applied,
          shareColumns: shareColumns.map((column) => column.name),
          shares,
          tables: tables.map((table) => table.name),
        };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result.applied).toEqual([
      [10, "subsonic_state"],
      [11, "performance_indexes"],
      [12, "artist_follows"],
      [13, "playlist_folders"],
      [14, "videos"],
      [15, "search_index"],
      [16, "server_settings"],
      [17, "user_theme"],
      [18, "user_locale"],
      [19, "listenbrainz_username"],
      [20, "federation"],
      [21, "scrobble_connections"],
      [22, "musicbrainz_releases"],
      [23, "api_tokens"],
      [24, "full_api_tokens"],
      [25, "token_security"],
    ]);
    expect(result.tables).toEqual(stateTables);
    expect(result.shareColumns).toContain("description");
    expect(result.shares).toEqual([{ id: "share", description: null }]);
  });

  test("adds playlist folders to a populated database without rewriting playlists", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        yield* sql.unsafe("PRAGMA foreign_keys = OFF");
        yield* sql.unsafe("DROP INDEX playlists_folder");
        yield* sql.unsafe("DROP INDEX playlists_owner");
        yield* sql.unsafe("DROP INDEX playlists_cover");
        yield* sql.unsafe(`
          CREATE TABLE playlists_legacy (
            id TEXT PRIMARY KEY,
            owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            description TEXT,
            mode TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'auto', 'hybrid')),
            rule TEXT,
            frozen INTEGER NOT NULL DEFAULT 0,
            cover_id TEXT REFERENCES blobs (id) ON DELETE SET NULL,
            sort_hint TEXT NOT NULL DEFAULT 'manual',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            CHECK (mode = 'manual' OR rule IS NOT NULL)
          )`);
        yield* sql.unsafe("DROP TABLE playlists");
        yield* sql.unsafe("ALTER TABLE playlists_legacy RENAME TO playlists");
        yield* sql.unsafe("CREATE INDEX playlists_owner ON playlists (owner_id)");
        yield* sql.unsafe("DROP TABLE playlist_folders");
        yield* sql.unsafe("PRAGMA foreign_keys = ON");
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id >= 13`;
        const at = "2026-01-01T00:00:00Z";
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES ('owner', 'owner', 'Owner', 'hash', 'owner', ${at})`;
        yield* sql`INSERT INTO playlists (id, owner_id, name, mode, rule, created_at, updated_at)
          VALUES ('manual', 'owner', 'Manuelle', 'manual', NULL, ${at}, ${at}),
            ('auto', 'owner', 'Auto', 'auto', 'genre:rap', ${at}, ${at})`;
        const applied = yield* runMigrations;
        yield* migrations["13_playlist_folders"];
        const playlists = yield* sql<{ id: string; folder_id: string | null; updated_at: string }>`
          SELECT id, folder_id, updated_at FROM playlists ORDER BY id`;
        const folders = yield* sql`SELECT * FROM playlist_folders`;
        const violations = yield* sql`PRAGMA foreign_key_check`;
        return { applied, playlists, folders, violations };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result.applied).toEqual([
      [13, "playlist_folders"],
      [14, "videos"],
      [15, "search_index"],
      [16, "server_settings"],
      [17, "user_theme"],
      [18, "user_locale"],
      [19, "listenbrainz_username"],
      [20, "federation"],
      [21, "scrobble_connections"],
      [22, "musicbrainz_releases"],
      [23, "api_tokens"],
      [24, "full_api_tokens"],
      [25, "token_security"],
    ]);
    expect(result.playlists).toEqual([
      { id: "auto", folder_id: null, updated_at: "2026-01-01T00:00:00Z" },
      { id: "manual", folder_id: null, updated_at: "2026-01-01T00:00:00Z" },
    ]);
    expect(result.folders).toEqual([]);
    expect(result.violations).toEqual([]);
  });

  test("rolls migrations 16, 15, 14, 13 then 12 back without losing playlists, then reapplies them", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-01-01T00:00:00Z";
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES ('owner', 'owner', 'Owner', 'hash', 'owner', ${at})`;
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
          VALUES ('artist', 'Artist', 'artist', ${at}, ${at})`;
        yield* sql`INSERT INTO artist_follows (user_id, artist_id, created_at) VALUES ('owner', 'artist', ${at})`;
        yield* sql`INSERT INTO playlist_folders (id, owner_id, name, position, created_at, updated_at)
          VALUES ('folder', 'owner', 'Soirées', 1, ${at}, ${at})`;
        yield* sql`INSERT INTO playlists (id, owner_id, name, mode, folder_id, created_at, updated_at)
          VALUES ('playlist', 'owner', 'Mine', 'manual', 'folder', ${at}, ${at})`;
        yield* sql`INSERT INTO videos (id, title, duration_ms, width, height, path, format, size_bytes, added_at, updated_at)
          VALUES ('video', 'Clip', 1000, 640, 360, '/lib/Videos/Clip.mp4', 'mp4', 10, ${at}, ${at})`;
        const schemaObjects = sql<{ name: string }>`
          SELECT name FROM sqlite_master
          WHERE name IN ('videos', 'playlist_folders', 'playlist_folders_owner_order', 'playlists_folder',
            'artist_follows', 'artist_follows_artist', 'artist_follows_user_created')
          ORDER BY name`;
        const playlistColumns = sql<{
          name: string;
        }>`SELECT name FROM pragma_table_info('playlists')`;
        for (const scope of ["read", "write", "full"]) {
          yield* sql`INSERT INTO api_tokens (id, user_id, name, token_hash, scope, created_at)
            VALUES (${scope}, 'owner', ${scope}, ${scope}, ${scope}, ${at})`;
        }
        for (const id of ["cookie", "full", "server-token:owner"]) {
          yield* sql`INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at)
            VALUES (${id}, 'owner', ${id}, ${at}, ${at}, ${at})`;
        }
        for (const [id, parent, networks, fingerprint] of [
          ["child", "full", "[]", null],
          ["restricted", null, '["10.0.0.0/8"]', null],
          ["from-server-key", null, "[]", "fingerprint"],
        ]) {
          yield* sql`INSERT INTO api_tokens
              (id, user_id, name, token_hash, scope, created_at, parent_id, allowed_networks, server_key_fingerprint)
            VALUES (${id}, 'owner', ${id}, ${id}, 'read', ${at}, ${parent}, ${networks}, ${fingerprint})`;
        }
        const tokenSecurity = yield* rollbackLatestMigration();
        const openTokens = yield* sql<{ id: string }>`SELECT id FROM api_tokens ORDER BY id`;
        const fullApiTokens = yield* rollbackLatestMigration();
        const keptTokens = yield* sql<{ id: string }>`SELECT id FROM api_tokens ORDER BY id`;
        const keptSessions = yield* sql<{ id: string }>`SELECT id FROM sessions`;
        const apiTokens = yield* rollbackLatestMigration();
        const apiTokenTables = yield* sql`
          SELECT name FROM sqlite_master WHERE name LIKE 'api_tokens%'`;
        const musicbrainzReleases = yield* rollbackLatestMigration();
        const musicbrainzTables = yield* sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE name LIKE 'musicbrainz_%'`;
        const scrobbleConnections = yield* rollbackLatestMigration();
        const federation = yield* rollbackLatestMigration();
        const federationTables = yield* sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'federation_%'`;
        const listenbrainzUsername = yield* rollbackLatestMigration();
        const usernameColumns = yield* sql<{
          name: string;
        }>`SELECT name FROM pragma_table_info('user_settings')`;
        const userLocale = yield* rollbackLatestMigration();
        const localeColumns = yield* sql<{
          name: string;
        }>`SELECT name FROM pragma_table_info('user_settings')`;
        const userTheme = yield* rollbackLatestMigration();
        const themeColumns = yield* sql<{
          name: string;
        }>`SELECT name FROM pragma_table_info('user_settings')`;
        const serverSettings = yield* rollbackLatestMigration();
        const searchIndex = yield* rollbackLatestMigration();
        const first = yield* rollbackLatestMigration();
        const afterFirst = yield* schemaObjects;
        const second = yield* rollbackLatestMigration();
        const afterSecond = yield* schemaObjects;
        const columnsAfterSecond = yield* playlistColumns;
        const third = yield* rollbackLatestMigration();
        const afterThird = yield* schemaObjects;
        const refused = yield* Effect.flip(rollbackLatestMigration());
        const playlists = yield* sql`SELECT id, name FROM playlists`;
        const reapplied = yield* runMigrations;
        const violations = yield* sql`PRAGMA foreign_key_check`;
        return {
          tokenSecurity,
          openTokens: openTokens.map((row) => row.id),
          fullApiTokens,
          keptTokens: keptTokens.map((row) => row.id),
          keptSessions: keptSessions.map((row) => row.id),
          apiTokens,
          apiTokenTables,
          musicbrainzReleases,
          musicbrainzTables,
          scrobbleConnections,
          federation,
          federationTables,
          listenbrainzUsername,
          usernameColumns: usernameColumns.map((row) => row.name),
          userLocale,
          localeColumns: localeColumns.map((row) => row.name),
          userTheme,
          themeColumns: themeColumns.map((row) => row.name),
          serverSettings,
          searchIndex,
          first,
          afterFirst: afterFirst.map((row) => row.name),
          second,
          afterSecond: afterSecond.map((row) => row.name),
          columnsAfterSecond: columnsAfterSecond.map((row) => row.name),
          third,
          afterThird: afterThird.map((row) => row.name),
          refused,
          playlists,
          reapplied,
          restored: (yield* schemaObjects).map((row) => row.name),
          violations,
        };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result.tokenSecurity).toBe("25_token_security");
    expect(result.openTokens).toEqual(["full", "read", "write"]);
    expect(result.fullApiTokens).toBe("24_full_api_tokens");
    expect(result.keptTokens).toEqual(["read", "write"]);
    expect(result.keptSessions).toEqual(["cookie"]);
    expect(result.apiTokens).toBe("23_api_tokens");
    expect(result.apiTokenTables).toEqual([]);
    expect(result.musicbrainzReleases).toBe("22_musicbrainz_releases");
    expect(result.musicbrainzTables).toEqual([]);
    expect(result.scrobbleConnections).toBe("21_scrobble_connections");
    expect(result.federation).toBe("20_federation");
    expect(result.federationTables).toEqual([]);
    expect(result.listenbrainzUsername).toBe("19_listenbrainz_username");
    expect(result.usernameColumns).not.toContain("listenbrainz_username");
    expect(result.usernameColumns).toContain("locale");
    expect(result.userLocale).toBe("18_user_locale");
    expect(result.localeColumns).not.toContain("locale");
    expect(result.localeColumns).toContain("theme");
    expect(result.userTheme).toBe("17_user_theme");
    expect(result.themeColumns).not.toContain("theme");
    expect(result.serverSettings).toBe("16_server_settings");
    expect(result.searchIndex).toBe("15_search_index");
    expect(result.first).toBe("14_videos");
    expect(result.afterFirst).not.toContain("videos");
    expect(result.second).toBe("13_playlist_folders");
    expect(result.afterSecond).toEqual([
      "artist_follows",
      "artist_follows_artist",
      "artist_follows_user_created",
    ]);
    expect(result.columnsAfterSecond).not.toContain("folder_id");
    expect(result.third).toBe("12_artist_follows");
    expect(result.afterThird).toEqual([]);
    expect(result.refused).toMatchObject({
      _tag: "RollbackUnavailable",
      migration: "11_performance_indexes",
    });
    expect(result.playlists).toEqual([{ id: "playlist", name: "Mine" }]);
    expect(result.reapplied).toEqual([
      [12, "artist_follows"],
      [13, "playlist_folders"],
      [14, "videos"],
      [15, "search_index"],
      [16, "server_settings"],
      [17, "user_theme"],
      [18, "user_locale"],
      [19, "listenbrainz_username"],
      [20, "federation"],
      [21, "scrobble_connections"],
      [22, "musicbrainz_releases"],
      [23, "api_tokens"],
      [24, "full_api_tokens"],
      [25, "token_security"],
    ]);
    expect(result.restored).toHaveLength(7);
    expect(result.violations).toEqual([]);
  });

  test("indexes existing albums and artists, then drops and rebuilds the search index", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-01-01T00:00:00Z";
        const searchObjects = sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE name IN ('albums_fts', 'artists_fts') ORDER BY name`;
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        yield* rollbackLatestMigration();
        const rolledBack = yield* rollbackLatestMigration();
        const afterRollback = (yield* searchObjects).map((row) => row.name);
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
          VALUES ('artist', 'Beyoncé', 'Beyonce', ${at}, ${at})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at)
          VALUES ('album', 'Renaissance', 'Renaissance', ${at}, ${at})`;
        yield* sql`INSERT INTO album_artists (album_id, artist_id, position) VALUES ('album', 'artist', 0)`;
        const reapplied = yield* runMigrations;
        const albums = yield* sql<{ title: string }>`
          SELECT title FROM albums_fts WHERE albums_fts MATCH 'beyonce'`;
        yield* sql`UPDATE artists SET name = 'Queen Bey' WHERE id = 'artist'`;
        const renamed = yield* sql<{ title: string }>`
          SELECT title FROM albums_fts WHERE albums_fts MATCH 'artists : queen'`;
        const artists = yield* sql<{ name: string }>`
          SELECT name FROM artists_fts WHERE artists_fts MATCH 'queen'`;
        return { rolledBack, afterRollback, reapplied, albums, renamed, artists };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(result.rolledBack).toBe("15_search_index");
    expect(result.afterRollback).toEqual([]);
    expect(result.reapplied).toEqual([
      [15, "search_index"],
      [16, "server_settings"],
      [17, "user_theme"],
      [18, "user_locale"],
      [19, "listenbrainz_username"],
      [20, "federation"],
      [21, "scrobble_connections"],
      [22, "musicbrainz_releases"],
      [23, "api_tokens"],
      [24, "full_api_tokens"],
      [25, "token_security"],
    ]);
    expect(result.albums).toEqual([{ title: "Renaissance" }]);
    expect(result.renamed).toEqual([{ title: "Renaissance" }]);
    expect(result.artists).toEqual([{ name: "Queen Bey" }]);
  });
});
