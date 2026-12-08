import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { nowIso, uuidv7 } from "../ids.ts";

export interface ExistingTrack {
  readonly id: string;
  readonly path: string;
  readonly source_path: string;
  readonly source_mtime: number | null;
  readonly source_size: number | null;
  readonly content_hash: string | null;
  readonly missing: number;
}

export const listTracksBySource = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<ExistingTrack>`
    SELECT id, path, source_path, source_mtime, source_size, content_hash, missing
    FROM tracks WHERE source_path IS NOT NULL`;
  return rows;
});

export const findTrackByHash = (contentHash: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string; title: string }>`
      SELECT id, title FROM tracks WHERE content_hash = ${contentHash} LIMIT 1`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findTrackByIsrc = (isrc: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string; title: string }>`
      SELECT id, title FROM tracks WHERE isrc = ${isrc} LIMIT 1`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findOrCreateArtist = (name: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const existing = yield* sql<{ id: string }>`
      SELECT id FROM artists WHERE name = ${name} COLLATE NOCASE LIMIT 1`;
    const found = existing[0];
    if (found !== undefined) return found.id;
    const id = uuidv7();
    const timestamp = nowIso();
    yield* sql`
      INSERT INTO artists (id, name, sort_name, added_at, updated_at)
      VALUES (${id}, ${name}, ${name}, ${timestamp}, ${timestamp})`;
    return id;
  });

export const findOrCreateAlbum = (input: {
  readonly title: string;
  readonly year: number | null;
  readonly releaseDate: string | null;
  readonly artistId: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const existing = yield* sql<{ id: string }>`
      SELECT al.id FROM albums al
      JOIN album_artists aa ON aa.album_id = al.id
      WHERE al.title = ${input.title} COLLATE NOCASE AND aa.artist_id = ${input.artistId}
      LIMIT 1`;
    const found = existing[0];
    if (found !== undefined) return found.id;
    const id = uuidv7();
    const timestamp = nowIso();
    yield* sql`
      INSERT INTO albums (id, title, sort_title, year, release_date, release_type, added_at, updated_at)
      VALUES (${id}, ${input.title}, ${input.title}, ${input.year}, ${input.releaseDate}, 'album', ${timestamp}, ${timestamp})`;
    yield* sql`
      INSERT INTO album_artists (album_id, artist_id, position, role)
      VALUES (${id}, ${input.artistId}, 0, 'primary')`;
    return id;
  });

export interface TrackWrite {
  readonly id: string;
  readonly title: string;
  readonly albumId: string;
  readonly trackNo: number | null;
  readonly discNo: number | null;
  readonly durationMs: number;
  readonly path: string;
  readonly sourcePath: string;
  readonly sourceMtime: number;
  readonly sourceSize: number;
  readonly contentHash: string;
  readonly format: string;
  readonly bitRate: number | null;
  readonly sampleRate: number | null;
  readonly channels: number | null;
  readonly sizeBytes: number;
  readonly isrc: string | null;
  readonly mbid: string | null;
  readonly releaseDate: string | null;
}

export const insertTrackArtists = (trackId: string, artistIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const [position, artistId] of artistIds.entries()) {
      yield* sql`
        INSERT OR IGNORE INTO track_artists (track_id, artist_id, position, role)
        VALUES (${trackId}, ${artistId}, ${position}, ${position === 0 ? "primary" : "featured"})`;
    }
  });

export const insertTrack = (track: TrackWrite) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const timestamp = nowIso();
    yield* sql`
      INSERT INTO tracks (
        id, title, album_id, track_no, disc_no, duration_ms, path, source_path,
        source_mtime, source_size, content_hash, format, bit_rate, sample_rate,
        channels, size_bytes, isrc, mbid, release_date,
        added_at, updated_at
      ) VALUES (
        ${track.id}, ${track.title}, ${track.albumId}, ${track.trackNo}, ${track.discNo},
        ${track.durationMs}, ${track.path}, ${track.sourcePath}, ${track.sourceMtime},
        ${track.sourceSize}, ${track.contentHash}, ${track.format}, ${track.bitRate},
        ${track.sampleRate}, ${track.channels},
        ${track.sizeBytes}, ${track.isrc}, ${track.mbid}, ${track.releaseDate},
        ${timestamp}, ${timestamp}
      )`;
  });

export const updateTrack = (track: TrackWrite) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const timestamp = nowIso();
    yield* sql`
      UPDATE tracks SET
        title = ${track.title}, album_id = ${track.albumId}, track_no = ${track.trackNo},
        disc_no = ${track.discNo}, duration_ms = ${track.durationMs}, path = ${track.path},
        source_mtime = ${track.sourceMtime}, source_size = ${track.sourceSize},
        content_hash = ${track.contentHash}, format = ${track.format},
        bit_rate = ${track.bitRate}, sample_rate = ${track.sampleRate},
        channels = ${track.channels}, size_bytes = ${track.sizeBytes},
        isrc = ${track.isrc}, mbid = ${track.mbid}, release_date = ${track.releaseDate},
        missing = 0, updated_at = ${timestamp}
      WHERE id = ${track.id}`;
  });

export const setMissing = (ids: ReadonlyArray<string>, missing: boolean) =>
  Effect.gen(function* () {
    if (ids.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE tracks SET missing = ${missing ? 1 : 0}
      WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  });

export interface LoudnessCandidate {
  readonly id: string;
  readonly path: string;
}

export const countTracksWithoutLoudness = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ total: number }>`
    SELECT COUNT(*) AS total FROM tracks WHERE loudness_lufs IS NULL AND missing = 0`;
  return rows[0]?.total ?? 0;
});

export const listTracksWithoutLoudness = (input: {
  readonly after: string;
  readonly limit: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<LoudnessCandidate>`
      SELECT id, path FROM tracks
      WHERE loudness_lufs IS NULL AND missing = 0 AND id > ${input.after}
      ORDER BY id
      LIMIT ${input.limit}`;
    return rows;
  });

export const setTrackLoudness = (input: {
  readonly trackId: string;
  readonly loudnessLufs: number;
  readonly loudnessPeakDb: number | null;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE tracks SET loudness_lufs = ${input.loudnessLufs},
        loudness_peak_db = ${input.loudnessPeakDb}, updated_at = ${nowIso()}
      WHERE id = ${input.trackId}`;
  });

export const startJob = (kind: "scan" | "acquire" | "import" | "transcode" | "backfill") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = uuidv7();
    yield* sql`
      INSERT INTO jobs (id, kind, state, progress, created_at, started_at)
      VALUES (${id}, ${kind}, 'running', 0, ${nowIso()}, ${nowIso()})`;
    return id;
  });

export const updateJobProgress = (id: string, progress: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE jobs SET progress = ${progress} WHERE id = ${id}`;
  });

export const finishJob = (
  id: string,
  state: "succeeded" | "failed" | "canceled",
  result: unknown,
  errorCode: string | null,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE jobs SET state = ${state}, progress = ${state === "succeeded" ? 1 : 0},
        result = ${JSON.stringify(result)}, error_code = ${errorCode}, finished_at = ${nowIso()}
      WHERE id = ${id}`;
  });

export const checkHealth = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`SELECT 1 AS ok`;
  const tracks = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM tracks`;
  return { libraryTracks: tracks[0]?.total ?? 0 };
});
