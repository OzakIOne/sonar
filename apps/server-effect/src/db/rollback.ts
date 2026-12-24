import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { dropSearchIndex } from "./search-index.ts";

export class RollbackUnavailable extends Schema.TaggedError<
  RollbackUnavailable,
  { readonly brand: unique symbol }
>()("RollbackUnavailable", {
  migration: Schema.String,
}) {}

const dropArtistFollows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS artist_follows_user_created`;
  yield* sql`DROP INDEX IF EXISTS artist_follows_artist`;
  yield* sql`DROP TABLE IF EXISTS artist_follows`;
});

const dropPlaylistFolders = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS playlists_folder`;
  yield* sql.unsafe("ALTER TABLE playlists DROP COLUMN folder_id");
  yield* sql`DROP INDEX IF EXISTS playlist_folders_owner_order`;
  yield* sql`DROP TABLE IF EXISTS playlist_folders`;
});

const dropVideos = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS videos_added`;
  yield* sql`DROP INDEX IF EXISTS videos_hash`;
  yield* sql`DROP INDEX IF EXISTS videos_source`;
  yield* sql`DROP TABLE IF EXISTS videos`;
});

const dropServerSettings = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP TABLE IF EXISTS server_settings`;
});

const dropUserTheme = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe("ALTER TABLE user_settings DROP COLUMN theme");
});

const dropUserLocale = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe("ALTER TABLE user_settings DROP COLUMN locale");
});

const dropListenbrainzUsername = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe("ALTER TABLE user_settings DROP COLUMN listenbrainz_username");
});

const dropFederation = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE tracks SET missing = 1 WHERE id IN (SELECT track_id FROM federation_tracks)`;
  yield* sql`DROP TABLE IF EXISTS federation_tracks`;
  yield* sql`DROP TABLE IF EXISTS federation_peers`;
  yield* sql`DROP TABLE IF EXISTS federation_grants`;
});

const dropScrobbleConnections = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE scrobble_outbox_closed (
      play_id TEXT NOT NULL REFERENCES plays (id) ON DELETE CASCADE,
      service TEXT NOT NULL CHECK (service IN ('lastfm', 'listenbrainz')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      next_attempt_at TEXT,
      delivered_at TEXT,
      PRIMARY KEY (play_id, service)
    )`;
  yield* sql`
    INSERT INTO scrobble_outbox_closed
      (play_id, service, attempts, last_error, next_attempt_at, delivered_at)
    SELECT play_id, service, attempts, last_error, next_attempt_at, delivered_at
    FROM scrobble_outbox WHERE service IN ('lastfm', 'listenbrainz')`;
  yield* sql`DROP TABLE scrobble_outbox`;
  yield* sql.unsafe("ALTER TABLE scrobble_outbox_closed RENAME TO scrobble_outbox");
  yield* sql`CREATE INDEX scrobble_outbox_pending ON scrobble_outbox (delivered_at, next_attempt_at)`;
  yield* sql`DROP TABLE IF EXISTS scrobble_connections`;
});

const dropMusicbrainzReleases = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP TABLE IF EXISTS musicbrainz_releases`;
  yield* sql`DROP INDEX IF EXISTS musicbrainz_artists_mbid`;
  yield* sql`DROP TABLE IF EXISTS musicbrainz_artists`;
});

const dropApiTokens = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS api_tokens_user`;
  yield* sql`DROP TABLE IF EXISTS api_tokens`;
});

const closeFullApiTokens = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE api_tokens_closed (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      scope TEXT NOT NULL CHECK (scope IN ('read', 'write')),
      created_at TEXT NOT NULL,
      expires_at TEXT,
      last_used_at TEXT
    )`;
  yield* sql`
    INSERT INTO api_tokens_closed
      (id, user_id, name, token_hash, scope, created_at, expires_at, last_used_at)
    SELECT id, user_id, name, token_hash, scope, created_at, expires_at, last_used_at
    FROM api_tokens WHERE scope IN ('read', 'write')`;
  yield* sql`DELETE FROM sessions
    WHERE id LIKE 'server-token:%' OR id IN (SELECT id FROM api_tokens)`;
  yield* sql`DROP TABLE api_tokens`;
  yield* sql.unsafe("ALTER TABLE api_tokens_closed RENAME TO api_tokens");
  yield* sql`CREATE INDEX api_tokens_user ON api_tokens (user_id)`;
});

const dropTokenSecurity = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP TABLE security_events`;
  yield* sql`DROP TABLE api_token_addresses`;
  yield* sql`
    CREATE TABLE api_tokens_previous (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      scope TEXT NOT NULL CHECK (scope IN ('read', 'write', 'full')),
      created_at TEXT NOT NULL,
      expires_at TEXT,
      last_used_at TEXT
    )`;
  yield* sql`
    INSERT INTO api_tokens_previous
      (id, user_id, name, token_hash, scope, created_at, expires_at, last_used_at)
    SELECT id, user_id, name, token_hash, scope, created_at, expires_at, last_used_at
    FROM api_tokens
    WHERE allowed_networks = '[]' AND parent_id IS NULL AND server_key_fingerprint IS NULL`;
  yield* sql`DELETE FROM sessions
    WHERE id IN (SELECT id FROM api_tokens) AND id NOT IN (SELECT id FROM api_tokens_previous)`;
  yield* sql`DROP TABLE api_tokens`;
  yield* sql.unsafe("ALTER TABLE api_tokens_previous RENAME TO api_tokens");
  yield* sql`CREATE INDEX api_tokens_user ON api_tokens (user_id)`;
});

const rollbacks = new Map([
  ["12_artist_follows", dropArtistFollows],
  ["13_playlist_folders", dropPlaylistFolders],
  ["14_videos", dropVideos],
  ["15_search_index", dropSearchIndex],
  ["16_server_settings", dropServerSettings],
  ["17_user_theme", dropUserTheme],
  ["18_user_locale", dropUserLocale],
  ["19_listenbrainz_username", dropListenbrainzUsername],
  ["20_federation", dropFederation],
  ["21_scrobble_connections", dropScrobbleConnections],
  ["22_musicbrainz_releases", dropMusicbrainzReleases],
  ["23_api_tokens", dropApiTokens],
  ["24_full_api_tokens", closeFullApiTokens],
  ["25_token_security", dropTokenSecurity],
]);

export const rollbackLatestMigration = Effect.fn("Migrations.rollbackLatest")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ migration_id: number; name: string }>`
    SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id DESC LIMIT 1`;
  const latest = rows[0];
  if (latest === undefined) return yield* new RollbackUnavailable({ migration: "none" });
  const migration = `${latest.migration_id}_${latest.name}`;
  const down = rollbacks.get(migration);
  if (down === undefined) return yield* new RollbackUnavailable({ migration });
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* down;
      yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = ${latest.migration_id}`;
    }),
  );
  return migration;
});
