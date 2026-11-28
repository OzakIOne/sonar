import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

export interface TrackMediaRow {
  readonly id: string;
  readonly path: string;
  readonly format: string;
  readonly content_hash: string | null;
  readonly album_id: string | null;
  readonly duration_ms: number;
}

export const getTrackMedia = (trackId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<TrackMediaRow>`
      SELECT id, path, format, content_hash, album_id, duration_ms
      FROM tracks WHERE id = ${trackId}`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const getAlbumCoverId = (albumId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ cover_id: string | null }>`
      SELECT cover_id FROM albums WHERE id = ${albumId}`;
    return Option.fromUndefinedOr(rows[0]);
  });

export interface BlobRow {
  readonly id: string;
  readonly mime: string;
  readonly size_bytes: number;
  readonly path: string;
  readonly sha256: string;
}

export const findBlobBySha = (sha256: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows =
      yield* sql<BlobRow>`SELECT id, mime, size_bytes, path, sha256 FROM blobs WHERE sha256 = ${sha256}`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findBlob = (blobId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<BlobRow>`
      SELECT id, mime, size_bytes, path, sha256 FROM blobs WHERE id = ${blobId}`;
    return Option.fromUndefinedOr(rows[0]);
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
