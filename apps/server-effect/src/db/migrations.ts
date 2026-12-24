import { readFileSync } from "node:fs";
import { SCHEMA_PATH } from "@sonar/contract";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { createSearchIndex } from "./search-index.ts";
import { splitStatements } from "./split-statements.ts";

// The schema file is static: read once at module load so the migration effect only needs SqlClient.
const statements = splitStatements(readFileSync(SCHEMA_PATH, "utf8"));

const initialSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of statements) {
    yield* sql.unsafe(statement);
  }
});

const lidarrProvider = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe(`
    CREATE TABLE acquisition_requests_lidarr (
      id TEXT PRIMARY KEY,
      requested_by TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      provider TEXT NOT NULL CHECK (provider IN ('qobuz', 'deezer', 'youtube', 'local', 'lidarr')),
      provider_id TEXT NOT NULL,
      query TEXT,
      title TEXT,
      artist TEXT,
      album TEXT,
      status TEXT NOT NULL CHECK (status IN ('queued', 'resolving', 'downloading', 'importing', 'done', 'failed', 'canceled')),
      progress REAL NOT NULL DEFAULT 0,
      job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL,
      track_id TEXT REFERENCES tracks (id) ON DELETE SET NULL,
      error_code TEXT,
      idempotency_key TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  yield* sql.unsafe(`
    INSERT INTO acquisition_requests_lidarr
      (id, requested_by, provider, provider_id, query, title, artist, album, status,
       progress, job_id, track_id, error_code, idempotency_key, created_at, updated_at)
    SELECT id, requested_by, provider, provider_id, query, title, artist, album, status,
       progress, job_id, track_id, error_code, idempotency_key, created_at, updated_at
    FROM acquisition_requests`);
  yield* sql.unsafe("DROP TABLE acquisition_requests");
  yield* sql.unsafe("ALTER TABLE acquisition_requests_lidarr RENAME TO acquisition_requests");
  yield* sql.unsafe(`
    CREATE UNIQUE INDEX acquisition_idempotency ON acquisition_requests (idempotency_key)
      WHERE idempotency_key IS NOT NULL`);
  yield* sql.unsafe("CREATE INDEX acquisition_status ON acquisition_requests (status, created_at)");
});

const trackFavorites = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS track_favorites (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, track_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS track_favorites_track ON track_favorites (track_id)`;
});

const trackLoudness = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('tracks')`;
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("loudness_lufs")) {
    yield* sql.unsafe("ALTER TABLE tracks ADD COLUMN loudness_lufs REAL");
  }
  if (!names.has("loudness_peak_db")) {
    yield* sql.unsafe("ALTER TABLE tracks ADD COLUMN loudness_peak_db REAL");
  }
});

const shareLinks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS share_links (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      created_by TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      target_type TEXT NOT NULL CHECK (target_type IN ('track', 'album', 'playlist')),
      target_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS share_links_owner ON share_links (created_by, created_at DESC)`;
});

const playbackHandoff = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS playback_players (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      session_id TEXT REFERENCES sessions (id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      proof_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS playback_players_user ON playback_players (user_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS playback_players_session ON playback_players (session_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS playback_offers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      source_player_id TEXT NOT NULL REFERENCES playback_players (id) ON DELETE CASCADE,
      source_name TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('offered', 'pending', 'granted')),
      control_version INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT NOT NULL,
      request_id TEXT,
      destination_player_id TEXT REFERENCES playback_players (id) ON DELETE SET NULL,
      destination_name TEXT,
      snapshot_json TEXT,
      granted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS playback_offers_user_state ON playback_offers (user_id, state, expires_at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS playback_offers_source ON playback_offers (source_player_id, state, expires_at)`;
});

const socialRooms = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS social_rooms (
      id TEXT PRIMARY KEY,
      host_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      queue_version INTEGER NOT NULL DEFAULT 1 CHECK (queue_version >= 1),
      created_at TEXT NOT NULL,
      closed_at TEXT
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS social_rooms_host ON social_rooms (host_id, closed_at)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS social_room_invitations (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL UNIQUE REFERENCES social_rooms (id) ON DELETE CASCADE,
      recipient_id TEXT REFERENCES users (id) ON DELETE SET NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      accepted_at TEXT,
      ended_at TEXT
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS social_room_invitations_recipient ON social_room_invitations (recipient_id, ended_at)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS social_room_queue_entries (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES social_rooms (id) ON DELETE CASCADE,
      track_id TEXT NOT NULL,
      position INTEGER NOT NULL
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS social_room_queue_entries_room ON social_room_queue_entries (room_id, position)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS social_room_edit_keys (
      room_id TEXT NOT NULL REFERENCES social_rooms (id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (room_id, user_id, idempotency_key)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS social_room_edit_keys_age ON social_room_edit_keys (room_id, created_at)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS taste_blends (
      id TEXT PRIMARY KEY,
      inviter_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      recipient_id TEXT REFERENCES users (id) ON DELETE SET NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS taste_blends_inviter ON taste_blends (inviter_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS taste_blends_recipient ON taste_blends (recipient_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS taste_blend_consents (
      blend_id TEXT NOT NULL REFERENCES taste_blends (id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      granted_at TEXT NOT NULL,
      revoked_at TEXT,
      PRIMARY KEY (blend_id, user_id)
    )`;
});

const subsonicCredentials = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS subsonic_credentials (
      user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
      password_enc TEXT NOT NULL,
      api_key_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    )`;
});

const subsonicState = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS album_stars (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      album_id TEXT NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, album_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS album_stars_album ON album_stars (album_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS artist_stars (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, artist_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS artist_stars_artist ON artist_stars (artist_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS track_ratings (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, track_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS track_ratings_track ON track_ratings (track_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS album_ratings (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      album_id TEXT NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, album_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS album_ratings_album ON album_ratings (album_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS artist_ratings (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, artist_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS artist_ratings_artist ON artist_ratings (artist_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS play_queues (
      user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
      current_index INTEGER,
      position_ms INTEGER NOT NULL DEFAULT 0 CHECK (position_ms >= 0),
      changed_at TEXT NOT NULL,
      changed_by TEXT NOT NULL
    )`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS play_queue_entries (
      user_id TEXT NOT NULL REFERENCES play_queues (user_id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position >= 0),
      track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, position)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS play_queue_entries_track ON play_queue_entries (track_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bookmarks (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
      position_ms INTEGER NOT NULL CHECK (position_ms >= 0),
      comment TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, track_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS bookmarks_track ON bookmarks (track_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS internet_radio_stations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      stream_url TEXT NOT NULL,
      homepage_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`;
  const shareColumns = yield* sql<{ name: string }>`
    SELECT name FROM pragma_table_info('share_links')`;
  if (!shareColumns.some((column) => column.name === "description")) {
    yield* sql.unsafe("ALTER TABLE share_links ADD COLUMN description TEXT");
  }
});

const performanceIndexes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS tracks_loudness_pending ON tracks (id) WHERE loudness_lufs IS NULL AND missing = 0`;
  yield* sql`CREATE INDEX IF NOT EXISTS tracks_album_order ON tracks (album_id, disc_no, track_no)`;
  yield* sql`CREATE INDEX IF NOT EXISTS tracks_title_nocase ON tracks (title COLLATE NOCASE, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS tracks_missing_added ON tracks (missing, added_at DESC, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS albums_added ON albums (added_at DESC, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS albums_title_nocase ON albums (title COLLATE NOCASE)`;
  yield* sql`CREATE INDEX IF NOT EXISTS albums_cover ON albums (cover_id) WHERE cover_id IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS artists_added ON artists (added_at DESC, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS artists_image ON artists (image_id) WHERE image_id IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS playlists_cover ON playlists (cover_id) WHERE cover_id IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS plays_user_track_played ON plays (user_id, track_id, played_at DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS jobs_kind_state_finished ON jobs (kind, state, finished_at DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS track_artists_order ON track_artists (track_id, position, artist_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS album_artists_order ON album_artists (album_id, position, artist_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS album_stars_user_created ON album_stars (user_id, created_at DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS track_favorites_user_created ON track_favorites (user_id, created_at DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS album_ratings_user_rating ON album_ratings (user_id, rating DESC, updated_at DESC)`;
});

const artistFollows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS artist_follows (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, artist_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS artist_follows_artist ON artist_follows (artist_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS artist_follows_user_created ON artist_follows (user_id, created_at DESC)`;
});

const playlistFolders = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS playlist_folders (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position REAL NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS playlist_folders_owner_order ON playlist_folders (owner_id, position, created_at, id)`;
  const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('playlists')`;
  if (!columns.some((column) => column.name === "folder_id")) {
    yield* sql.unsafe(
      "ALTER TABLE playlists ADD COLUMN folder_id TEXT REFERENCES playlist_folders (id) ON DELETE SET NULL",
    );
  }
  yield* sql`CREATE INDEX IF NOT EXISTS playlists_folder ON playlists (folder_id) WHERE folder_id IS NOT NULL`;
});

const videos = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      duration_ms INTEGER NOT NULL,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      path TEXT NOT NULL UNIQUE,
      source_path TEXT,
      source_mtime INTEGER,
      source_size INTEGER,
      content_hash TEXT,
      missing INTEGER NOT NULL DEFAULT 0,
      format TEXT NOT NULL CHECK (format IN ('mp4', 'webm', 'mkv', 'mov', 'm4v')),
      size_bytes INTEGER,
      added_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS videos_added ON videos (missing, added_at DESC, id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS videos_hash ON videos (content_hash)`;
  yield* sql`CREATE INDEX IF NOT EXISTS videos_source ON videos (source_path)`;
});

const serverSettings = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS server_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`;
});

const userTheme = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('user_settings')`;
  if (!columns.some((column) => column.name === "theme")) {
    yield* sql.unsafe("ALTER TABLE user_settings ADD COLUMN theme TEXT");
  }
});

const listenbrainzUsername = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('user_settings')`;
  if (!columns.some((column) => column.name === "listenbrainz_username")) {
    yield* sql.unsafe("ALTER TABLE user_settings ADD COLUMN listenbrainz_username TEXT");
  }
});

const userLocale = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('user_settings')`;
  if (!columns.some((column) => column.name === "locale")) {
    yield* sql.unsafe("ALTER TABLE user_settings ADD COLUMN locale TEXT");
  }
});

const federation = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS federation_grants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    )`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS federation_peers (
      id TEXT PRIMARY KEY,
      server_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      token_enc TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'online', 'offline', 'unauthorized')),
      revision TEXT,
      last_seen_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      removed_at TEXT
    )`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS federation_tracks (
      track_id TEXT PRIMARY KEY REFERENCES tracks (id) ON DELETE CASCADE,
      peer_id TEXT NOT NULL REFERENCES federation_peers (id) ON DELETE RESTRICT,
      remote_id TEXT NOT NULL,
      content_hash TEXT,
      fingerprint TEXT NOT NULL DEFAULT '',
      listed INTEGER NOT NULL DEFAULT 1,
      UNIQUE (peer_id, remote_id)
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS federation_tracks_hash ON federation_tracks (content_hash)`;
});

const scrobbleConnections = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS scrobble_connections (
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      service TEXT NOT NULL,
      credentials_enc TEXT NOT NULL,
      username TEXT,
      address TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, service)
    )`;
  yield* sql`
    CREATE TABLE scrobble_outbox_open (
      play_id TEXT NOT NULL REFERENCES plays (id) ON DELETE CASCADE,
      service TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      next_attempt_at TEXT,
      delivered_at TEXT,
      PRIMARY KEY (play_id, service)
    )`;
  yield* sql`
    INSERT INTO scrobble_outbox_open
      (play_id, service, attempts, last_error, next_attempt_at, delivered_at)
    SELECT play_id, service, attempts, last_error, next_attempt_at, delivered_at
    FROM scrobble_outbox`;
  yield* sql`DROP TABLE scrobble_outbox`;
  yield* sql.unsafe("ALTER TABLE scrobble_outbox_open RENAME TO scrobble_outbox");
  yield* sql`CREATE INDEX scrobble_outbox_pending ON scrobble_outbox (delivered_at, next_attempt_at)`;
});

const musicbrainzReleases = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS musicbrainz_artists (
      artist_id TEXT PRIMARY KEY REFERENCES artists (id) ON DELETE CASCADE,
      mbid TEXT,
      state TEXT NOT NULL CHECK (state IN ('identified', 'ambiguous', 'not_found')),
      checked_at TEXT NOT NULL,
      releases_checked_at TEXT,
      CHECK ((state = 'identified') = (mbid IS NOT NULL))
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS musicbrainz_artists_mbid ON musicbrainz_artists (mbid)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS musicbrainz_releases (
      artist_mbid TEXT NOT NULL,
      release_group_id TEXT NOT NULL,
      title TEXT NOT NULL,
      release_type TEXT NOT NULL,
      release_date TEXT NOT NULL,
      PRIMARY KEY (artist_mbid, release_group_id)
    )`;
});

const apiTokens = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      scope TEXT NOT NULL CHECK (scope IN ('read', 'write')),
      created_at TEXT NOT NULL,
      expires_at TEXT,
      last_used_at TEXT
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS api_tokens_user ON api_tokens (user_id)`;
});

const fullApiTokens = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE api_tokens_full (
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
    INSERT INTO api_tokens_full
      (id, user_id, name, token_hash, scope, created_at, expires_at, last_used_at)
    SELECT id, user_id, name, token_hash, scope, created_at, expires_at, last_used_at
    FROM api_tokens`;
  yield* sql`DROP TABLE api_tokens`;
  yield* sql.unsafe("ALTER TABLE api_tokens_full RENAME TO api_tokens");
  yield* sql`CREATE INDEX api_tokens_user ON api_tokens (user_id)`;
});

const tokenSecurity = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE api_tokens ADD COLUMN parent_id TEXT REFERENCES api_tokens (id) ON DELETE CASCADE`;
  yield* sql`ALTER TABLE api_tokens ADD COLUMN server_key_fingerprint TEXT`;
  yield* sql`ALTER TABLE api_tokens ADD COLUMN allowed_networks TEXT NOT NULL DEFAULT '[]'`;
  yield* sql`ALTER TABLE api_tokens ADD COLUMN last_used_address TEXT`;
  yield* sql`CREATE INDEX api_tokens_parent ON api_tokens (parent_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS api_token_addresses (
      token_id TEXT NOT NULL REFERENCES api_tokens (id) ON DELETE CASCADE,
      address TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY (token_id, address)
    )`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS security_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      actor_kind TEXT NOT NULL CHECK (actor_kind IN ('session', 'api_token', 'server_key')),
      actor_token_id TEXT,
      actor_name TEXT,
      address TEXT,
      subject TEXT,
      created_at TEXT NOT NULL,
      seen_at TEXT
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS security_events_user ON security_events (user_id, id)`;
});

export const migrations = {
  "1_initial_schema": initialSchema,
  "2_lidarr_provider": lidarrProvider,
  "3_track_favorites": trackFavorites,
  "4_track_loudness": trackLoudness,
  "5_share_links": shareLinks,
  "6_playback_handoff": playbackHandoff,
  "8_social_rooms": socialRooms,
  "9_subsonic_credentials": subsonicCredentials,
  "10_subsonic_state": subsonicState,
  "11_performance_indexes": performanceIndexes,
  "12_artist_follows": artistFollows,
  "13_playlist_folders": playlistFolders,
  "14_videos": videos,
  "15_search_index": createSearchIndex,
  "16_server_settings": serverSettings,
  "17_user_theme": userTheme,
  "18_user_locale": userLocale,
  "19_listenbrainz_username": listenbrainzUsername,
  "20_federation": federation,
  "21_scrobble_connections": scrobbleConnections,
  "22_musicbrainz_releases": musicbrainzReleases,
  "23_api_tokens": apiTokens,
  "24_full_api_tokens": fullApiTokens,
  "25_token_security": tokenSecurity,
};
