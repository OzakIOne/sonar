import { createHash } from "node:crypto";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";

const TrackFormat = Schema.Literals(["flac", "m4a", "mp3", "opus", "ogg", "wav"]);

const CatalogTrackRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  album_id: Schema.NullOr(Schema.String),
  album_title: Schema.NullOr(Schema.String),
  album_artist: Schema.NullOr(Schema.String),
  cover_id: Schema.NullOr(Schema.String),
  track_no: Schema.NullOr(Schema.Number),
  disc_no: Schema.NullOr(Schema.Number),
  duration_ms: Schema.Number,
  format: TrackFormat,
  bit_rate: Schema.NullOr(Schema.Number),
  sample_rate: Schema.NullOr(Schema.Number),
  channels: Schema.NullOr(Schema.Number),
  size_bytes: Schema.NullOr(Schema.Number),
  content_hash: Schema.NullOr(Schema.String),
  explicit: Schema.Number,
  release_date: Schema.NullOr(Schema.String),
  loudness_lufs: Schema.NullOr(Schema.Number),
  loudness_peak_db: Schema.NullOr(Schema.Number),
});

const TrackArtistRow = Schema.Struct({
  track_id: Schema.String,
  name: Schema.String,
});

const MediaRow = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  format: Schema.String,
  content_hash: Schema.NullOr(Schema.String),
  album_id: Schema.NullOr(Schema.String),
  duration_ms: Schema.Number,
});

const CoverRow = Schema.Struct({
  id: Schema.String,
  mime: Schema.String,
  size_bytes: Schema.Number,
  path: Schema.String,
  sha256: Schema.String,
});

export interface FederationAlbum {
  readonly title: string;
  readonly artist: string;
  readonly coverId: string | null;
}

export interface FederationTrack {
  readonly id: string;
  readonly title: string;
  readonly artists: ReadonlyArray<string>;
  readonly album: FederationAlbum | null;
  readonly trackNo: number | null;
  readonly discNo: number | null;
  readonly durationMs: number;
  readonly format: typeof TrackFormat.Type;
  readonly bitRate: number | null;
  readonly sampleRate: number | null;
  readonly channels: number | null;
  readonly sizeBytes: number | null;
  readonly contentHash: string | null;
  readonly explicit: boolean;
  readonly releaseDate: string | null;
  readonly loudnessLufs: number | null;
  readonly loudnessPeakDb: number | null;
}

export interface FederationCatalogPage {
  readonly revision: string;
  readonly items: ReadonlyArray<FederationTrack>;
  readonly nextCursor: string | null;
}

const exportedTrackRows = (input: { readonly after: string | null; readonly limit: number }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT
        t.id,
        t.title,
        t.album_id,
        al.title AS album_title,
        COALESCE((
          SELECT ar.name FROM album_artists aa
          JOIN artists ar ON ar.id = aa.artist_id
          WHERE aa.album_id = al.id
          ORDER BY aa.position, aa.artist_id
          LIMIT 1
        ), '') AS album_artist,
        al.cover_id,
        t.track_no,
        t.disc_no,
        t.duration_ms,
        t.format,
        t.bit_rate,
        t.sample_rate,
        t.channels,
        t.size_bytes,
        t.content_hash,
        t.explicit,
        t.release_date,
        t.loudness_lufs,
        t.loudness_peak_db
      FROM tracks t
      LEFT JOIN albums al ON al.id = t.album_id
      LEFT JOIN federation_tracks ft ON ft.track_id = t.id
      WHERE t.missing = 0
        AND ft.track_id IS NULL
        AND (${input.after} IS NULL OR t.id > ${input.after})
      ORDER BY t.id
      LIMIT ${input.limit}`;
    return yield* decodeRows(CatalogTrackRow, rows);
  });

const allExportedArtists = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT ta.track_id, ar.name
    FROM track_artists ta
    JOIN artists ar ON ar.id = ta.artist_id
    WHERE ta.track_id IN (
      SELECT t.id FROM tracks t
      LEFT JOIN federation_tracks ft ON ft.track_id = t.id
      WHERE t.missing = 0 AND ft.track_id IS NULL
    )
    ORDER BY ta.track_id, ta.position, ta.artist_id`;
  const decoded = yield* decodeRows(TrackArtistRow, rows);
  const grouped = new Map<string, string[]>();
  for (const row of decoded) {
    const names = grouped.get(row.track_id) ?? [];
    names.push(row.name);
    grouped.set(row.track_id, names);
  }
  return grouped;
});

const artistsForTracks = (trackIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (trackIds.length === 0) return new Map<string, string[]>();
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT ta.track_id, ar.name
      FROM track_artists ta
      JOIN artists ar ON ar.id = ta.artist_id
      WHERE ta.track_id IN (SELECT value FROM json_each(${JSON.stringify(trackIds)}))
      ORDER BY ta.track_id, ta.position, ta.artist_id`;
    const decoded = yield* decodeRows(TrackArtistRow, rows);
    const grouped = new Map<string, string[]>();
    for (const row of decoded) {
      const names = grouped.get(row.track_id) ?? [];
      names.push(row.name);
      grouped.set(row.track_id, names);
    }
    return grouped;
  });

const toFederationTrack = (input: {
  readonly row: typeof CatalogTrackRow.Type;
  readonly artists: ReadonlyArray<string>;
}): FederationTrack => ({
  id: input.row.id,
  title: input.row.title,
  artists: input.artists,
  album:
    input.row.album_id === null
      ? null
      : {
          title: input.row.album_title ?? "",
          artist: input.row.album_artist ?? "",
          coverId: input.row.cover_id,
        },
  trackNo: input.row.track_no,
  discNo: input.row.disc_no,
  durationMs: input.row.duration_ms,
  format: input.row.format,
  bitRate: input.row.bit_rate,
  sampleRate: input.row.sample_rate,
  channels: input.row.channels,
  sizeBytes: input.row.size_bytes,
  contentHash: input.row.content_hash,
  explicit: input.row.explicit === 1,
  releaseDate: input.row.release_date,
  loudnessLufs: input.row.loudness_lufs,
  loudnessPeakDb: input.row.loudness_peak_db,
});

const ChangeCounterRow = Schema.Struct({
  data_version: Schema.Number,
  changes: Schema.Number,
});

const revisionCache = new WeakMap<
  SqlClient.SqlClient,
  { readonly databaseState: string; readonly revision: string }
>();

const readDatabaseState = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT data_version, total_changes() AS changes FROM pragma_data_version`;
  const counters = yield* decodeRowOption(ChangeCounterRow, rows[0]);
  return Option.match(counters, {
    onNone: () => null,
    onSome: (row) => `${row.data_version}:${row.changes}`,
  });
});

const catalogRevision = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const databaseState = yield* readDatabaseState;
  const cached = revisionCache.get(sql);
  if (databaseState !== null && cached?.databaseState === databaseState) return cached.revision;
  const rows = yield* exportedTrackRows({ after: null, limit: -1 });
  const artists = yield* allExportedArtists;
  const hash = createHash("sha256");
  for (const row of rows) {
    hash.update(JSON.stringify(toFederationTrack({ row, artists: artists.get(row.id) ?? [] })));
  }
  const revision = hash.digest("hex");
  if (databaseState !== null) revisionCache.set(sql, { databaseState, revision });
  return revision;
});

export const readFederationCatalog = Effect.fn("FederationCatalog.read")(function* (input: {
  readonly cursor: string | undefined;
  readonly limit: number;
}) {
  const revision = yield* catalogRevision;
  if (input.limit === 0) {
    return { revision, items: [], nextCursor: null } satisfies FederationCatalogPage;
  }
  const rows = yield* exportedTrackRows({
    after: input.cursor ?? null,
    limit: input.limit + 1,
  });
  const pageRows = rows.slice(0, input.limit);
  const artists = yield* artistsForTracks(pageRows.map((row) => row.id));
  const items = pageRows.map((row) =>
    toFederationTrack({ row, artists: artists.get(row.id) ?? [] }),
  );
  const last = pageRows.at(-1);
  const nextCursor = rows.length > input.limit && last !== undefined ? last.id : null;
  return { revision, items, nextCursor } satisfies FederationCatalogPage;
});

export const findFederationTrackMedia = (trackId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT t.id, t.path, t.format, t.content_hash, t.album_id, t.duration_ms
      FROM tracks t
      LEFT JOIN federation_tracks ft ON ft.track_id = t.id
      WHERE t.id = ${trackId}
        AND t.missing = 0
        AND ft.track_id IS NULL`;
    return yield* decodeRowOption(MediaRow, rows[0]);
  });

export const findFederationCover = (coverId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT b.id, b.mime, b.size_bytes, b.path, b.sha256
      FROM blobs b
      WHERE b.id = ${coverId}
        AND EXISTS (
          SELECT 1 FROM tracks t
          JOIN albums al ON al.id = t.album_id
          LEFT JOIN federation_tracks ft ON ft.track_id = t.id
          WHERE al.cover_id = b.id
            AND t.missing = 0
            AND ft.track_id IS NULL
        )`;
    return yield* decodeRowOption(CoverRow, rows[0]);
  });
