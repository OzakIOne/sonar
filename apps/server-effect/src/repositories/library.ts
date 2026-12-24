import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { nowIso, uuidv7 } from "../ids.ts";

const jobFinishListeners = new Map<string, Set<() => void>>();

export const notifyJobFinished = (jobId: string): void => {
  const listeners = jobFinishListeners.get(jobId);
  if (listeners === undefined) return;
  jobFinishListeners.delete(jobId);
  for (const listener of listeners) listener();
};

export const waitForJobSignal = (jobId: string, timeoutMs: number): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    let settled = false;
    const done = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const set = jobFinishListeners.get(jobId);
      if (set !== undefined) {
        set.delete(done);
        if (set.size === 0) jobFinishListeners.delete(jobId);
      }
      resume(Effect.void);
    };
    let set = jobFinishListeners.get(jobId);
    if (set === undefined) {
      set = new Set();
      jobFinishListeners.set(jobId, set);
    }
    set.add(done);
    const timer = setTimeout(done, timeoutMs);
    return Effect.sync(() => {
      clearTimeout(timer);
      const current = jobFinishListeners.get(jobId);
      if (current !== undefined) {
        current.delete(done);
        if (current.size === 0) jobFinishListeners.delete(jobId);
      }
    });
  });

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

export const listExistingArtistsAndAlbums = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const artists = yield* sql<{ id: string; name: string }>`SELECT id, name FROM artists`;
  const albums = yield* sql<{ id: string; title: string; artist_id: string }>`
    SELECT al.id, al.title, aa.artist_id
    FROM albums al
    JOIN album_artists aa ON aa.album_id = al.id`;
  return { artists, albums };
});

export const findTrackByHash = (contentHash: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string; title: string }>`
      SELECT id, title FROM tracks
      WHERE content_hash = ${contentHash}
        AND NOT EXISTS (SELECT 1 FROM federation_tracks ft WHERE ft.track_id = tracks.id)
      LIMIT 1`;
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

export const insertArtist = (input: {
  readonly id: string;
  readonly name: string;
  readonly timestamp: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO artists (id, name, sort_name, added_at, updated_at)
      VALUES (${input.id}, ${input.name}, ${input.name}, ${input.timestamp}, ${input.timestamp})`;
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

export const insertAlbum = (input: {
  readonly id: string;
  readonly title: string;
  readonly year: number | null;
  readonly releaseDate: string | null;
  readonly artistId: string;
  readonly timestamp: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO albums (id, title, sort_title, year, release_date, release_type, added_at, updated_at)
      VALUES (${input.id}, ${input.title}, ${input.title}, ${input.year}, ${input.releaseDate}, 'album', ${input.timestamp}, ${input.timestamp})`;
    yield* sql`
      INSERT INTO album_artists (album_id, artist_id, position, role)
      VALUES (${input.id}, ${input.artistId}, 0, 'primary')`;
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

/** Which track already holds each recording ID: `tracks_mbid` allows a single holder. */
export const mbidHolders = (mbids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (mbids.length === 0) return new Map<string, string>();
    const rows = yield* sql<{ id: string; mbid: string }>`
      SELECT id, mbid FROM tracks
      WHERE mbid IN (SELECT value FROM json_each(${JSON.stringify(mbids)}))`;
    return new Map(rows.map((row) => [row.mbid, row.id]));
  });

export interface TrackArtistWrite {
  readonly trackId: string;
  readonly artistId: string;
  readonly position: number;
}

export const insertTrackArtists = (trackId: string, artistIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* Effect.forEach(
      artistIds.map((artistId, position) => ({ artistId, position })),
      ({ artistId, position }) =>
        sql`
          INSERT OR IGNORE INTO track_artists (track_id, artist_id, position, role)
          VALUES (${trackId}, ${artistId}, ${position}, ${position === 0 ? "primary" : "featured"})`,
      { discard: true },
    );
  });

export const insertTrackArtistsBatch = (rows: ReadonlyArray<TrackArtistWrite>) =>
  Effect.gen(function* () {
    if (rows.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    const chunkSize = 200;
    const chunks: Array<ReadonlyArray<TrackArtistWrite>> = [];
    for (let index = 0; index < rows.length; index += chunkSize) {
      chunks.push(rows.slice(index, index + chunkSize));
    }
    yield* Effect.forEach(
      chunks,
      (chunk) => {
        const first = chunk[0];
        if (first === undefined) return Effect.void;
        const mapped = chunk.map((entry) => ({
          track_id: entry.trackId,
          artist_id: entry.artistId,
          position: entry.position,
          role: entry.position === 0 ? "primary" : "featured",
        }));
        const nonEmpty: readonly [
          (typeof mapped)[number],
          ...ReadonlyArray<(typeof mapped)[number]>,
        ] = [
          mapped[0] ?? {
            track_id: first.trackId,
            artist_id: first.artistId,
            position: first.position,
            role: first.position === 0 ? "primary" : "featured",
          },
          ...mapped.slice(1),
        ];
        return sql`INSERT OR IGNORE INTO track_artists ${sql.insert(nonEmpty)}`.pipe(Effect.asVoid);
      },
      { discard: true },
    );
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

export const insertTracksBatch = (tracks: ReadonlyArray<TrackWrite>, timestamp: string) =>
  Effect.gen(function* () {
    if (tracks.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    const chunkSize = 40;
    const chunks: Array<ReadonlyArray<TrackWrite>> = [];
    for (let index = 0; index < tracks.length; index += chunkSize) {
      chunks.push(tracks.slice(index, index + chunkSize));
    }
    yield* Effect.forEach(
      chunks,
      (chunk) => {
        const first = chunk[0];
        if (first === undefined) return Effect.void;
        const toRow = (track: TrackWrite) => ({
          id: track.id,
          title: track.title,
          album_id: track.albumId,
          track_no: track.trackNo,
          disc_no: track.discNo,
          duration_ms: track.durationMs,
          path: track.path,
          source_path: track.sourcePath,
          source_mtime: track.sourceMtime,
          source_size: track.sourceSize,
          content_hash: track.contentHash,
          format: track.format,
          bit_rate: track.bitRate,
          sample_rate: track.sampleRate,
          channels: track.channels,
          size_bytes: track.sizeBytes,
          isrc: track.isrc,
          mbid: track.mbid,
          release_date: track.releaseDate,
          added_at: timestamp,
          updated_at: timestamp,
        });
        const nonEmpty: readonly [
          ReturnType<typeof toRow>,
          ...ReadonlyArray<ReturnType<typeof toRow>>,
        ] = [toRow(first), ...chunk.slice(1).map(toRow)];
        return sql`INSERT INTO tracks ${sql.insert(nonEmpty)}`.pipe(Effect.asVoid);
      },
      { discard: true },
    );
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

export const countMissingTracksBetween = (input: {
  readonly from: string;
  readonly before: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM tracks
      WHERE missing = 1 AND path NOT LIKE 'sonar-peer://%'
        AND path >= ${input.from} AND path < ${input.before}`;
    return rows[0]?.total ?? 0;
  });

export const countTracksWithoutLoudness = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ total: number }>`
    SELECT COUNT(*) AS total FROM tracks
    WHERE loudness_lufs IS NULL AND missing = 0 AND path NOT LIKE 'sonar-peer://%'`;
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
      WHERE loudness_lufs IS NULL AND missing = 0 AND path NOT LIKE 'sonar-peer://%'
        AND id > ${input.after}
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

export const setTrackLoudnessBatch = (
  updates: ReadonlyArray<{
    readonly trackId: string;
    readonly loudnessLufs: number;
    readonly loudnessPeakDb: number | null;
  }>,
) =>
  Effect.gen(function* () {
    if (updates.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    const timestamp = nowIso();
    yield* sql.withTransaction(
      Effect.forEach(
        updates,
        (entry) =>
          sql`
            UPDATE tracks SET loudness_lufs = ${entry.loudnessLufs},
              loudness_peak_db = ${entry.loudnessPeakDb}, updated_at = ${timestamp}
            WHERE id = ${entry.trackId}`,
        { discard: true },
      ),
    );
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

export const finishJob = <Result>(input: {
  readonly id: string;
  readonly state: "succeeded" | "failed" | "canceled";
  readonly result: Result;
  readonly errorCode: string | null;
  readonly message?: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE jobs SET state = ${input.state}, progress = ${input.state === "succeeded" ? 1 : 0},
        result = ${JSON.stringify(input.result)}, error_code = ${input.errorCode},
        message = ${input.message ?? null}, finished_at = ${nowIso()}
      WHERE id = ${input.id}`;
    notifyJobFinished(input.id);
  });

export const checkHealth = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`SELECT 1 AS ok`;
  const tracks = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM tracks`;
  return { libraryTracks: tracks[0]?.total ?? 0 };
});
