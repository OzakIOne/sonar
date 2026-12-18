import { JOB_STATES, type ImportSource, type JobState } from "@sonar/contract/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso, uuidv7 } from "../ids.ts";

const ImportStatsSchema = Schema.Struct({
  playlists: Schema.Number,
  tracks: Schema.Number,
  resolved: Schema.Number,
  skipped: Schema.Number,
});

const UnresolvedTrackSchema = Schema.Struct({
  title: Schema.String,
  artist: Schema.String,
  album: Schema.NullOr(Schema.String),
  reason: Schema.String,
});

const ImportReportPayloadSchema = Schema.Struct({
  unresolved: Schema.optionalKey(Schema.Array(UnresolvedTrackSchema)),
});

const ImportRowSchema = Schema.Struct({
  id: Schema.String,
  source: Schema.Literal("ytmusic"),
  status: Schema.Literals(JOB_STATES),
  stats: Schema.NullOr(Schema.String),
  report: Schema.NullOr(Schema.String),
  job_id: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
});

export type ImportStats = typeof ImportStatsSchema.Type;
export type UnresolvedTrack = typeof UnresolvedTrackSchema.Type;

export interface ImportReportDto {
  readonly id: string;
  readonly source: ImportSource;
  readonly status: JobState;
  readonly stats: ImportStats;
  readonly reportId: string;
  readonly unresolved: ReadonlyArray<UnresolvedTrack>;
}

const decodeStatsJson = Schema.decodeUnknownOption(Schema.fromJsonString(ImportStatsSchema));
const decodeReportJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(ImportReportPayloadSchema),
);
const emptyStats: ImportStats = { playlists: 0, tracks: 0, resolved: 0, skipped: 0 };

const toReport = (row: typeof ImportRowSchema.Type): ImportReportDto => {
  const stats =
    row.stats === null
      ? emptyStats
      : Option.getOrElse(decodeStatsJson(row.stats), () => emptyStats);
  const unresolved =
    row.report === null
      ? []
      : Option.match(decodeReportJson(row.report), {
          onNone: () => [],
          onSome: (parsed) => parsed.unresolved ?? [],
        });
  return {
    id: row.id,
    source: row.source,
    status: row.status,
    stats,
    reportId: row.id,
    unresolved,
  };
};

const SELECT =
  "SELECT id, source, status, stats, report, job_id, created_at, updated_at FROM imports";

export const insertImport = (input: { readonly userId: string; readonly jobId: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = uuidv7();
    const timestamp = nowIso();
    yield* sql`
      INSERT INTO imports (id, user_id, source, status, stats, report, job_id, created_at, updated_at)
      VALUES (${id}, ${input.userId}, 'ytmusic', 'queued', NULL, NULL, ${input.jobId}, ${timestamp}, ${timestamp})`;
    return id;
  });

export const updateImport = (
  id: string,
  input: {
    readonly status: "running" | "succeeded" | "failed";
    readonly stats?: ImportStats;
    readonly unresolved?: ReadonlyArray<UnresolvedTrack>;
  },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE imports SET
        status = ${input.status},
        stats = ${input.stats === undefined ? null : JSON.stringify(input.stats)},
        report = ${input.unresolved === undefined ? null : JSON.stringify({ unresolved: input.unresolved })},
        updated_at = ${nowIso()}
      WHERE id = ${id}`;
  });

export const getImport = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`${sql.literal(SELECT)} WHERE id = ${id}`;
    const row = yield* decodeRowOption(ImportRowSchema, rows[0]);
    return Option.map(row, toReport);
  });

export const listImports = (input: {
  readonly status: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rawRows = yield* sql`
      ${sql.literal(SELECT)}
      WHERE (${input.status ?? null} IS NULL OR status = ${input.status ?? null})
      ORDER BY created_at DESC, id DESC
      LIMIT ${input.limit} OFFSET ${input.offset}`;
    const rows = yield* decodeRows(ImportRowSchema, rawRows);
    const total = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM imports
      WHERE (${input.status ?? null} IS NULL OR status = ${input.status ?? null})`;
    return {
      items: rows.map(toReport),
      total: total[0]?.total ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });

const candidateLimit = 2;

export const trackIdsByIsrc = (isrc: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT id FROM tracks WHERE isrc = ${isrc} LIMIT ${candidateLimit}`;
    return rows.map((row) => row.id);
  });

export const trackIdsByTitleAndArtist = (input: {
  readonly title: string;
  readonly artist: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT t.id FROM tracks t
      WHERE t.title = ${input.title} COLLATE NOCASE
        AND EXISTS (
          SELECT 1 FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = t.id AND a.name = ${input.artist} COLLATE NOCASE
        )
      LIMIT ${candidateLimit}`;
    return rows.map((row) => row.id);
  });

export const customTagIdBySlug = (slug: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id
      WHERE f.key = 'custom' AND t.slug = ${slug}`;
    return Option.fromUndefinedOr(rows[0]?.id);
  });

export const assertImportTag = (input: { readonly trackId: string; readonly tagId: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT OR IGNORE INTO track_tags (track_id, tag_id, source, confidence, created_at, updated_at)
      VALUES (${input.trackId}, ${input.tagId}, 'import', 1, ${nowIso()}, ${nowIso()})`;
  });
