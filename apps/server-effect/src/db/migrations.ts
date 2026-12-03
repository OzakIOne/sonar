import { readFileSync } from "node:fs";
import { SCHEMA_PATH } from "@sonar/contract";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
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

export const migrations = {
  "1_initial_schema": initialSchema,
  "2_lidarr_provider": lidarrProvider,
  "3_track_favorites": trackFavorites,
  "4_track_loudness": trackLoudness,
  "5_share_links": shareLinks,
};
