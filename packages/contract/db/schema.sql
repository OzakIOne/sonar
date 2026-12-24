PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);

CREATE TABLE server_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  scrobble_lastfm INTEGER NOT NULL DEFAULT 0,
  scrobble_listenbrainz INTEGER NOT NULL DEFAULT 0,
  listenbrainz_token_enc BLOB,
  listenbrainz_username TEXT,
  lastfm_session_enc BLOB,
  lastfm_username TEXT,
  offline_limit_bytes INTEGER,
  theme TEXT,
  locale TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE blobs (
  id TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE artists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_name TEXT NOT NULL,
  mbid TEXT,
  image_id TEXT REFERENCES blobs (id) ON DELETE SET NULL,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX artists_mbid ON artists (mbid) WHERE mbid IS NOT NULL;
CREATE INDEX artists_name ON artists (name COLLATE NOCASE);

CREATE TABLE albums (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  sort_title TEXT NOT NULL,
  year INTEGER,
  release_date TEXT,
  release_type TEXT NOT NULL DEFAULT 'album'
    CHECK (release_type IN ('album', 'single', 'ep', 'compilation', 'soundtrack', 'live')),
  mbid TEXT,
  cover_id TEXT REFERENCES blobs (id) ON DELETE SET NULL,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX albums_mbid ON albums (mbid) WHERE mbid IS NOT NULL;
CREATE INDEX albums_title ON albums (sort_title COLLATE NOCASE);
CREATE INDEX albums_year ON albums (year);

CREATE TABLE album_artists (
  album_id TEXT NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
  artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'primary',
  PRIMARY KEY (album_id, artist_id)
);
CREATE INDEX album_artists_artist ON album_artists (artist_id);

CREATE TABLE tracks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  album_id TEXT REFERENCES albums (id) ON DELETE SET NULL,
  track_no INTEGER,
  disc_no INTEGER,
  duration_ms INTEGER NOT NULL,
  path TEXT NOT NULL UNIQUE,
  source_path TEXT,
  source_mtime INTEGER,
  source_size INTEGER,
  content_hash TEXT,
  missing INTEGER NOT NULL DEFAULT 0,
  format TEXT NOT NULL CHECK (format IN ('flac', 'm4a', 'mp3', 'opus', 'ogg', 'wav')),
  bit_rate INTEGER,
  sample_rate INTEGER,
  channels INTEGER,
  loudness_lufs REAL,
  loudness_peak_db REAL,
  size_bytes INTEGER,
  isrc TEXT,
  mbid TEXT,
  explicit INTEGER NOT NULL DEFAULT 0,
  bpm REAL,
  energy INTEGER CHECK (energy IS NULL OR (energy BETWEEN 1 AND 5)),
  version TEXT NOT NULL DEFAULT 'original'
    CHECK (version IN ('original', 'remix', 'live', 'edit', 'sped-up', 'slowed', 'instrumental', 'acapella', 'extended')),
  language TEXT,
  release_date TEXT,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX tracks_isrc ON tracks (isrc) WHERE isrc IS NOT NULL;
CREATE UNIQUE INDEX tracks_mbid ON tracks (mbid) WHERE mbid IS NOT NULL;
CREATE INDEX tracks_album ON tracks (album_id);
CREATE INDEX tracks_added ON tracks (added_at);
CREATE INDEX tracks_release ON tracks (release_date);
CREATE INDEX tracks_hash ON tracks (content_hash);
CREATE INDEX tracks_source ON tracks (source_path);

CREATE TABLE federation_grants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE federation_peers (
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
);

CREATE TABLE federation_tracks (
  track_id TEXT PRIMARY KEY REFERENCES tracks (id) ON DELETE CASCADE,
  peer_id TEXT NOT NULL REFERENCES federation_peers (id) ON DELETE RESTRICT,
  remote_id TEXT NOT NULL,
  content_hash TEXT,
  fingerprint TEXT NOT NULL DEFAULT '',
  listed INTEGER NOT NULL DEFAULT 1,
  UNIQUE (peer_id, remote_id)
);
CREATE INDEX federation_tracks_hash ON federation_tracks (content_hash);

CREATE TABLE videos (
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
);
CREATE INDEX videos_added ON videos (missing, added_at DESC, id);
CREATE INDEX videos_hash ON videos (content_hash);
CREATE INDEX videos_source ON videos (source_path);

CREATE TABLE track_artists (
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'primary',
  PRIMARY KEY (track_id, artist_id)
);
CREATE INDEX track_artists_artist ON track_artists (artist_id);

CREATE TABLE facets (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  value_type TEXT NOT NULL CHECK (value_type IN ('enum', 'number', 'date', 'text')),
  multiple INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  facet_id TEXT NOT NULL REFERENCES facets (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (facet_id, slug)
);
CREATE INDEX tags_name ON tags (name COLLATE NOCASE);

CREATE TABLE tag_aliases (
  tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tag_id, alias),
  UNIQUE (alias)
);
CREATE INDEX tag_aliases_tag ON tag_aliases (tag_id);

CREATE TABLE tag_parents (
  child_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  parent_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (child_id, parent_id),
  CHECK (child_id <> parent_id)
);
CREATE INDEX tag_parents_parent ON tag_parents (parent_id);

CREATE TABLE track_tags (
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  value_text TEXT,
  value_num REAL,
  value_date TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto', 'import')),
  confidence REAL NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (track_id, tag_id)
);
CREATE INDEX track_tags_tag ON track_tags (tag_id, track_id);

CREATE TABLE album_tags (
  album_id TEXT NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  value_text TEXT,
  value_num REAL,
  value_date TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto', 'import')),
  confidence REAL NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (album_id, tag_id)
);
CREATE INDEX album_tags_tag ON album_tags (tag_id, album_id);

CREATE TABLE artist_tags (
  artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  value_text TEXT,
  value_num REAL,
  value_date TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto', 'import')),
  confidence REAL NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (artist_id, tag_id)
);
CREATE INDEX artist_tags_tag ON artist_tags (tag_id, artist_id);

CREATE TABLE playlist_folders (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX playlist_folders_owner_order ON playlist_folders (owner_id, position, created_at, id);

CREATE TABLE playlists (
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
  folder_id TEXT REFERENCES playlist_folders (id) ON DELETE SET NULL,
  CHECK (mode = 'manual' OR rule IS NOT NULL)
);
CREATE INDEX playlists_owner ON playlists (owner_id);
CREATE INDEX playlists_folder ON playlists (folder_id) WHERE folder_id IS NOT NULL;

CREATE TABLE playlist_items (
  playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  position REAL NOT NULL,
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'pin', 'exclusion')),
  added_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (playlist_id, track_id)
);
CREATE INDEX playlist_items_order ON playlist_items (playlist_id, position);
CREATE INDEX playlist_items_track ON playlist_items (track_id);

CREATE TABLE saved_views (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  sort TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX saved_views_owner ON saved_views (owner_id);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('scan', 'acquire', 'import', 'transcode', 'backfill')),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'succeeded', 'failed', 'canceled')),
  progress REAL NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 1),
  message TEXT,
  payload TEXT,
  result TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX jobs_state ON jobs (state, created_at);

CREATE TABLE acquisition_requests (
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
);
CREATE UNIQUE INDEX acquisition_idempotency ON acquisition_requests (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX acquisition_status ON acquisition_requests (status, created_at);

CREATE TABLE idempotency_keys (
  endpoint TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_body TEXT NOT NULL,
  status INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (endpoint, key)
);

CREATE TABLE track_favorites (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX track_favorites_track ON track_favorites (track_id);

CREATE TABLE plays (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  played_at TEXT NOT NULL,
  duration_played_ms INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('web', 'pwa', 'api')),
  scrobbled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX plays_user ON plays (user_id, played_at DESC);
CREATE INDEX plays_track ON plays (track_id);

CREATE TABLE scrobble_outbox (
  play_id TEXT NOT NULL REFERENCES plays (id) ON DELETE CASCADE,
  service TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at TEXT,
  delivered_at TEXT,
  PRIMARY KEY (play_id, service)
);
CREATE INDEX scrobble_outbox_pending ON scrobble_outbox (delivered_at, next_attempt_at);

CREATE TABLE scrobble_connections (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  service TEXT NOT NULL,
  credentials_enc TEXT NOT NULL,
  username TEXT,
  address TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, service)
);

CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('ytmusic')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  stats TEXT,
  report TEXT,
  job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE media_cache (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  last_accessed_at TEXT NOT NULL,
  expires_at TEXT,
  UNIQUE (provider, provider_id)
);
CREATE INDEX media_cache_lru ON media_cache (last_accessed_at);

CREATE TABLE transcode_cache (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  format TEXT NOT NULL,
  bit_rate INTEGER,
  path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  etag TEXT NOT NULL,
  last_accessed_at TEXT NOT NULL
);
CREATE INDEX transcode_cache_track ON transcode_cache (track_id, format, bit_rate);

CREATE VIRTUAL TABLE tracks_fts USING fts5 (title, artists, album);

CREATE TRIGGER tracks_fts_insert AFTER INSERT ON tracks BEGIN
  INSERT INTO tracks_fts (rowid, title, artists, album)
  VALUES (
    new.rowid,
    new.title,
    coalesce((SELECT group_concat(a.name, ' ') FROM track_artists ta JOIN artists a ON a.id = ta.artist_id WHERE ta.track_id = new.id), ''),
    coalesce((SELECT al.title FROM albums al WHERE al.id = new.album_id), '')
  );
END;

CREATE TRIGGER tracks_fts_delete AFTER DELETE ON tracks BEGIN
  DELETE FROM tracks_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER tracks_fts_update AFTER UPDATE OF title, album_id ON tracks BEGIN
  UPDATE tracks_fts
  SET title = new.title,
      album = coalesce((SELECT al.title FROM albums al WHERE al.id = new.album_id), '')
  WHERE rowid = new.rowid;
END;

CREATE TRIGGER track_artists_fts_insert AFTER INSERT ON track_artists BEGIN
  UPDATE tracks_fts
  SET artists = coalesce((SELECT group_concat(a.name, ' ') FROM track_artists ta JOIN artists a ON a.id = ta.artist_id WHERE ta.track_id = new.track_id), '')
  WHERE rowid = (SELECT rowid FROM tracks WHERE id = new.track_id);
END;

CREATE TRIGGER track_artists_fts_delete AFTER DELETE ON track_artists BEGIN
  UPDATE tracks_fts
  SET artists = coalesce((SELECT group_concat(a.name, ' ') FROM track_artists ta JOIN artists a ON a.id = ta.artist_id WHERE ta.track_id = old.track_id), '')
  WHERE rowid = (SELECT rowid FROM tracks WHERE id = old.track_id);
END;

INSERT INTO facets (id, key, name, value_type, multiple) VALUES
  ('fct_genre', 'genre', 'Genre', 'enum', 1),
  ('fct_mood', 'mood', 'Mood', 'enum', 1),
  ('fct_contexte', 'contexte', 'Contexte', 'enum', 1),
  ('fct_energie', 'energie', 'Énergie', 'number', 0),
  ('fct_langue', 'langue', 'Langue', 'enum', 0),
  ('fct_epoque', 'epoque', 'Époque', 'enum', 0),
  ('fct_version', 'version', 'Version', 'enum', 0),
  ('fct_bpm', 'bpm', 'BPM', 'number', 0),
  ('fct_custom', 'custom', 'Custom', 'text', 1);

CREATE TABLE IF NOT EXISTS share_links (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('track', 'album', 'playlist')),
  target_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  description TEXT
);
CREATE INDEX IF NOT EXISTS share_links_owner ON share_links (created_by, created_at DESC);

CREATE TABLE IF NOT EXISTS playback_players (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  proof_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS playback_players_user ON playback_players (user_id);
CREATE INDEX IF NOT EXISTS playback_players_session ON playback_players (session_id);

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
);
CREATE INDEX IF NOT EXISTS playback_offers_user_state ON playback_offers (user_id, state, expires_at);
CREATE INDEX IF NOT EXISTS playback_offers_source ON playback_offers (source_player_id, state, expires_at);

CREATE TABLE IF NOT EXISTS social_rooms (
  id TEXT PRIMARY KEY,
  host_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  queue_version INTEGER NOT NULL DEFAULT 1 CHECK (queue_version >= 1),
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS social_rooms_host ON social_rooms (host_id, closed_at);

CREATE TABLE IF NOT EXISTS social_room_invitations (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL UNIQUE REFERENCES social_rooms (id) ON DELETE CASCADE,
  recipient_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS social_room_invitations_recipient ON social_room_invitations (recipient_id, ended_at);

CREATE TABLE IF NOT EXISTS social_room_queue_entries (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES social_rooms (id) ON DELETE CASCADE,
  track_id TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS social_room_queue_entries_room ON social_room_queue_entries (room_id, position);

CREATE TABLE IF NOT EXISTS social_room_edit_keys (
  room_id TEXT NOT NULL REFERENCES social_rooms (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (room_id, user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS social_room_edit_keys_age ON social_room_edit_keys (room_id, created_at);

CREATE TABLE IF NOT EXISTS taste_blends (
  id TEXT PRIMARY KEY,
  inviter_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  recipient_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS taste_blends_inviter ON taste_blends (inviter_id);
CREATE INDEX IF NOT EXISTS taste_blends_recipient ON taste_blends (recipient_id);

CREATE TABLE IF NOT EXISTS taste_blend_consents (
  blend_id TEXT NOT NULL REFERENCES taste_blends (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY (blend_id, user_id)
);

CREATE TABLE IF NOT EXISTS subsonic_credentials (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  password_enc TEXT NOT NULL,
  api_key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('read', 'write', 'full')),
  created_at TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT,
  parent_id TEXT REFERENCES api_tokens (id) ON DELETE CASCADE,
  server_key_fingerprint TEXT,
  allowed_networks TEXT NOT NULL DEFAULT '[]',
  last_used_address TEXT
);
CREATE INDEX IF NOT EXISTS api_tokens_user ON api_tokens (user_id);
CREATE INDEX IF NOT EXISTS api_tokens_parent ON api_tokens (parent_id);

CREATE TABLE IF NOT EXISTS api_token_addresses (
  token_id TEXT NOT NULL REFERENCES api_tokens (id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (token_id, address)
);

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
);
CREATE INDEX IF NOT EXISTS security_events_user ON security_events (user_id, id);

CREATE TABLE IF NOT EXISTS album_stars (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  album_id TEXT NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, album_id)
);
CREATE INDEX IF NOT EXISTS album_stars_album ON album_stars (album_id);

CREATE TABLE IF NOT EXISTS artist_stars (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, artist_id)
);
CREATE INDEX IF NOT EXISTS artist_stars_artist ON artist_stars (artist_id);

CREATE TABLE IF NOT EXISTS track_ratings (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX IF NOT EXISTS track_ratings_track ON track_ratings (track_id);

CREATE TABLE IF NOT EXISTS album_ratings (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  album_id TEXT NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, album_id)
);
CREATE INDEX IF NOT EXISTS album_ratings_album ON album_ratings (album_id);

CREATE TABLE IF NOT EXISTS artist_ratings (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, artist_id)
);
CREATE INDEX IF NOT EXISTS artist_ratings_artist ON artist_ratings (artist_id);

CREATE TABLE IF NOT EXISTS play_queues (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  current_index INTEGER,
  position_ms INTEGER NOT NULL DEFAULT 0 CHECK (position_ms >= 0),
  changed_at TEXT NOT NULL,
  changed_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS play_queue_entries (
  user_id TEXT NOT NULL REFERENCES play_queues (user_id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, position)
);
CREATE INDEX IF NOT EXISTS play_queue_entries_track ON play_queue_entries (track_id);

CREATE TABLE IF NOT EXISTS bookmarks (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  position_ms INTEGER NOT NULL CHECK (position_ms >= 0),
  comment TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX IF NOT EXISTS bookmarks_track ON bookmarks (track_id);

CREATE TABLE IF NOT EXISTS internet_radio_stations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  stream_url TEXT NOT NULL,
  homepage_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS tracks_loudness_pending
  ON tracks (id) WHERE loudness_lufs IS NULL AND missing = 0;
CREATE INDEX IF NOT EXISTS tracks_album_order
  ON tracks (album_id, disc_no, track_no);
CREATE INDEX IF NOT EXISTS tracks_title_nocase
  ON tracks (title COLLATE NOCASE, id);
CREATE INDEX IF NOT EXISTS tracks_missing_added
  ON tracks (missing, added_at DESC, id);
CREATE INDEX IF NOT EXISTS albums_added
  ON albums (added_at DESC, id);
CREATE INDEX IF NOT EXISTS albums_title_nocase
  ON albums (title COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS albums_cover
  ON albums (cover_id) WHERE cover_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS artists_added
  ON artists (added_at DESC, id);
CREATE INDEX IF NOT EXISTS artists_image
  ON artists (image_id) WHERE image_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS playlists_cover
  ON playlists (cover_id) WHERE cover_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS plays_user_track_played
  ON plays (user_id, track_id, played_at DESC);
CREATE INDEX IF NOT EXISTS jobs_kind_state_finished
  ON jobs (kind, state, finished_at DESC);
CREATE INDEX IF NOT EXISTS track_artists_order
  ON track_artists (track_id, position, artist_id);
CREATE INDEX IF NOT EXISTS album_artists_order
  ON album_artists (album_id, position, artist_id);
CREATE INDEX IF NOT EXISTS album_stars_user_created
  ON album_stars (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS track_favorites_user_created
  ON track_favorites (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS album_ratings_user_rating
  ON album_ratings (user_id, rating DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS artist_follows (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  artist_id TEXT NOT NULL REFERENCES artists (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, artist_id)
);
CREATE INDEX IF NOT EXISTS artist_follows_artist ON artist_follows (artist_id);
CREATE INDEX IF NOT EXISTS artist_follows_user_created ON artist_follows (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS musicbrainz_artists (
  artist_id TEXT PRIMARY KEY REFERENCES artists (id) ON DELETE CASCADE,
  mbid TEXT,
  state TEXT NOT NULL CHECK (state IN ('identified', 'ambiguous', 'not_found')),
  checked_at TEXT NOT NULL,
  releases_checked_at TEXT,
  CHECK ((state = 'identified') = (mbid IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS musicbrainz_artists_mbid ON musicbrainz_artists (mbid);

CREATE TABLE IF NOT EXISTS musicbrainz_releases (
  artist_mbid TEXT NOT NULL,
  release_group_id TEXT NOT NULL,
  title TEXT NOT NULL,
  release_type TEXT NOT NULL,
  release_date TEXT NOT NULL,
  PRIMARY KEY (artist_mbid, release_group_id)
);

CREATE VIRTUAL TABLE IF NOT EXISTS albums_fts USING fts5 (title, artists, tokenize = 'unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE IF NOT EXISTS artists_fts USING fts5 (name, tokenize = 'unicode61 remove_diacritics 2');

CREATE TRIGGER IF NOT EXISTS albums_fts_insert AFTER INSERT ON albums BEGIN
  INSERT INTO albums_fts (rowid, title, artists) VALUES (new.rowid, new.title, coalesce((SELECT group_concat(a.name, ' ') FROM album_artists aa JOIN artists a ON a.id = aa.artist_id WHERE aa.album_id = new.id), ''));
END;

CREATE TRIGGER IF NOT EXISTS albums_fts_delete AFTER DELETE ON albums BEGIN
  DELETE FROM albums_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER IF NOT EXISTS albums_fts_update AFTER UPDATE OF title ON albums BEGIN
  UPDATE albums_fts SET title = new.title WHERE rowid = new.rowid;
END;

CREATE TRIGGER IF NOT EXISTS album_artists_fts_insert AFTER INSERT ON album_artists BEGIN
  UPDATE albums_fts SET artists = coalesce((SELECT group_concat(a.name, ' ') FROM album_artists aa JOIN artists a ON a.id = aa.artist_id WHERE aa.album_id = new.album_id), '')
  WHERE rowid = (SELECT rowid FROM albums WHERE id = new.album_id);
END;

CREATE TRIGGER IF NOT EXISTS album_artists_fts_delete AFTER DELETE ON album_artists BEGIN
  UPDATE albums_fts SET artists = coalesce((SELECT group_concat(a.name, ' ') FROM album_artists aa JOIN artists a ON a.id = aa.artist_id WHERE aa.album_id = old.album_id), '')
  WHERE rowid = (SELECT rowid FROM albums WHERE id = old.album_id);
END;

CREATE TRIGGER IF NOT EXISTS artists_fts_insert AFTER INSERT ON artists BEGIN
  INSERT INTO artists_fts (rowid, name) VALUES (new.rowid, new.name);
END;

CREATE TRIGGER IF NOT EXISTS artists_fts_delete AFTER DELETE ON artists BEGIN
  DELETE FROM artists_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER IF NOT EXISTS artists_fts_update AFTER UPDATE OF name ON artists BEGIN
  UPDATE artists_fts SET name = new.name WHERE rowid = new.rowid;
  UPDATE albums_fts
  SET artists = coalesce((SELECT group_concat(a.name, ' ') FROM album_artists aa JOIN artists a ON a.id = aa.artist_id WHERE aa.album_id = (SELECT al.id FROM albums al WHERE al.rowid = albums_fts.rowid)), '')
  WHERE rowid IN (SELECT al.rowid FROM albums al JOIN album_artists aa ON aa.album_id = al.id WHERE aa.artist_id = new.id);
END;
