import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption } from "../db/decode.ts";

export interface ExistingVideo {
  readonly id: string;
  readonly path: string;
  readonly source_path: string;
  readonly source_mtime: number | null;
  readonly source_size: number | null;
  readonly content_hash: string | null;
  readonly missing: number;
}

export interface VideoWrite {
  readonly id: string;
  readonly title: string;
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly path: string;
  readonly sourcePath: string;
  readonly sourceMtime: number;
  readonly sourceSize: number;
  readonly contentHash: string;
  readonly format: string;
  readonly sizeBytes: number;
}

export interface VideoDto {
  readonly id: string;
  readonly title: string;
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly format: string;
  readonly sizeBytes: number;
  readonly addedAt: string;
  readonly path: string;
}

interface VideoRow {
  readonly id: string;
  readonly title: string;
  readonly duration_ms: number;
  readonly width: number;
  readonly height: number;
  readonly format: string;
  readonly size_bytes: number | null;
  readonly added_at: string;
  readonly path: string;
}

const VideoMediaRowSchema = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  format: Schema.String,
  content_hash: Schema.NullOr(Schema.String),
});

export type VideoMediaRow = typeof VideoMediaRowSchema.Type;

const toDto = (row: VideoRow): VideoDto => ({
  id: row.id,
  title: row.title,
  durationMs: row.duration_ms,
  width: row.width,
  height: row.height,
  format: row.format,
  sizeBytes: row.size_bytes ?? 0,
  addedAt: row.added_at,
  path: row.path,
});

export const listVideosBySource = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<ExistingVideo>`
    SELECT id, path, source_path, source_mtime, source_size, content_hash, missing
    FROM videos WHERE source_path IS NOT NULL`;
  return rows;
});

export const listVideos = (input: {
  readonly q?: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const query = input.q?.trim() ?? "";
    const rows =
      query.length === 0
        ? yield* sql<VideoRow>`
            SELECT id, title, duration_ms, width, height, format, size_bytes, added_at, path
            FROM videos
            WHERE missing = 0
            ORDER BY added_at DESC, id DESC
            LIMIT ${input.limit} OFFSET ${input.offset}`
        : yield* sql<VideoRow>`
            SELECT id, title, duration_ms, width, height, format, size_bytes, added_at, path
            FROM videos
            WHERE missing = 0 AND instr(lower(title), lower(${query})) > 0
            ORDER BY added_at DESC, id DESC
            LIMIT ${input.limit} OFFSET ${input.offset}`;
    const totals =
      query.length === 0
        ? yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM videos WHERE missing = 0`
        : yield* sql<{ total: number }>`
            SELECT COUNT(*) AS total FROM videos
            WHERE missing = 0 AND instr(lower(title), lower(${query})) > 0`;
    return {
      items: rows.map(toDto),
      total: totals[0]?.total ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });

export const getVideoMedia = (videoId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT id, path, format, content_hash FROM videos WHERE id = ${videoId} AND missing = 0`;
    return yield* decodeRowOption(VideoMediaRowSchema, rows[0]);
  });

export const insertVideo = (video: VideoWrite) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const timestamp = new Date().toISOString();
    yield* sql`
      INSERT INTO videos (
        id, title, duration_ms, width, height, path, source_path, source_mtime,
        source_size, content_hash, format, size_bytes, added_at, updated_at
      ) VALUES (
        ${video.id}, ${video.title}, ${video.durationMs}, ${video.width}, ${video.height},
        ${video.path}, ${video.sourcePath}, ${video.sourceMtime}, ${video.sourceSize},
        ${video.contentHash}, ${video.format}, ${video.sizeBytes}, ${timestamp}, ${timestamp}
      )`;
  });

export const updateVideo = (video: VideoWrite) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const timestamp = new Date().toISOString();
    yield* sql`
      UPDATE videos SET
        title = ${video.title}, duration_ms = ${video.durationMs}, width = ${video.width},
        height = ${video.height}, path = ${video.path}, source_mtime = ${video.sourceMtime},
        source_size = ${video.sourceSize}, content_hash = ${video.contentHash},
        format = ${video.format}, size_bytes = ${video.sizeBytes}, missing = 0,
        updated_at = ${timestamp}
      WHERE id = ${video.id}`;
  });

export const setVideoMissing = (ids: ReadonlyArray<string>, missing: boolean) =>
  Effect.gen(function* () {
    if (ids.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE videos SET missing = ${missing ? 1 : 0}, updated_at = ${new Date().toISOString()}
      WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  });
