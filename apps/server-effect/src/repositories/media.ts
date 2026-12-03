import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption } from "../db/decode.ts";

const TrackMediaRowSchema = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  format: Schema.String,
  content_hash: Schema.NullOr(Schema.String),
  album_id: Schema.NullOr(Schema.String),
  duration_ms: Schema.Number,
});

export type TrackMediaRow = typeof TrackMediaRowSchema.Type;

const CoverRowSchema = Schema.Struct({
  cover_id: Schema.NullOr(Schema.String),
});

const BlobRowSchema = Schema.Struct({
  id: Schema.String,
  mime: Schema.String,
  size_bytes: Schema.Number,
  path: Schema.String,
  sha256: Schema.String,
});

export type BlobRow = typeof BlobRowSchema.Type;

export const getTrackMedia = (trackId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT id, path, format, content_hash, album_id, duration_ms
      FROM tracks WHERE id = ${trackId}`;
    return yield* decodeRowOption(TrackMediaRowSchema, rows[0]);
  });

export const getAlbumCoverId = (albumId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT cover_id FROM albums WHERE id = ${albumId}`;
    return yield* decodeRowOption(CoverRowSchema, rows[0]);
  });

export const findBlobBySha = (sha256: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows =
      yield* sql`SELECT id, mime, size_bytes, path, sha256 FROM blobs WHERE sha256 = ${sha256}`;
    return yield* decodeRowOption(BlobRowSchema, rows[0]);
  });

export const findBlob = (blobId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT id, mime, size_bytes, path, sha256 FROM blobs WHERE id = ${blobId}`;
    return yield* decodeRowOption(BlobRowSchema, rows[0]);
  });

export const insertBlob = (input: BlobRow) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT OR IGNORE INTO blobs (id, sha256, mime, size_bytes, path, created_at)
      VALUES (${input.id}, ${input.sha256}, ${input.mime}, ${input.size_bytes}, ${input.path}, ${new Date().toISOString()})`;
  });

export const setAlbumCover = (albumId: string, blobId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE albums SET cover_id = ${blobId}, updated_at = ${new Date().toISOString()} WHERE id = ${albumId}`;
  });
