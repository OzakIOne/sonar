import type { AcquisitionProvider, AcquisitionStatus } from "@sonar/contract/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { planAcquisitionTransition } from "../acquisition/lifecycle.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import { albumShown, trackShown } from "./track-visibility.ts";

export type { AcquisitionProvider, AcquisitionStatus };

export interface AcquisitionRequest {
  readonly id: string;
  readonly requestedBy: string;
  readonly provider: AcquisitionProvider;
  readonly providerId: string;
  readonly query: string | null;
  readonly title: string | null;
  readonly artist: string | null;
  readonly album: string | null;
  readonly status: AcquisitionStatus;
  readonly progress: number;
  readonly jobId: string | null;
  readonly trackId: string | null;
  readonly errorCode: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface Row {
  readonly id: string;
  readonly requested_by: string;
  readonly provider: AcquisitionProvider;
  readonly provider_id: string;
  readonly query: string | null;
  readonly title: string | null;
  readonly artist: string | null;
  readonly album: string | null;
  readonly status: AcquisitionStatus;
  readonly progress: number;
  readonly job_id: string | null;
  readonly track_id: string | null;
  readonly error_code: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const toRequest = (row: Row): AcquisitionRequest => ({
  id: row.id,
  requestedBy: row.requested_by,
  provider: row.provider,
  providerId: row.provider_id,
  query: row.query,
  title: row.title,
  artist: row.artist,
  album: row.album,
  status: row.status,
  progress: row.progress,
  jobId: row.job_id,
  trackId: row.track_id,
  errorCode: row.error_code,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const SELECT = `
  SELECT id, requested_by, provider, provider_id, query, title, artist, album, status,
         progress, job_id, track_id, error_code, created_at, updated_at
  FROM acquisition_requests`;

export const insertRequest = (input: {
  readonly userId: string;
  readonly provider: AcquisitionProvider;
  readonly providerId: string;
  readonly query: string | null;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly jobId: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = uuidv7();
    const timestamp = nowIso();
    yield* sql`
      INSERT INTO acquisition_requests
        (id, requested_by, provider, provider_id, query, title, artist, album, status, progress, job_id, created_at, updated_at)
      VALUES (${id}, ${input.userId}, ${input.provider}, ${input.providerId}, ${input.query},
        ${input.title}, ${input.artist}, ${input.album}, 'queued', 0, ${input.jobId}, ${timestamp}, ${timestamp})`;
    return id;
  });

export const findActiveRequest = Effect.fn("Acquisitions.findActiveRequest")(function* (input: {
  readonly provider: AcquisitionProvider;
  readonly providerId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ requestId: string; jobId: string }>`
    SELECT r.id AS "requestId", j.id AS "jobId"
    FROM acquisition_requests r JOIN jobs j ON j.id = r.job_id
    WHERE r.provider = ${input.provider} AND r.provider_id = ${input.providerId}
      AND r.status NOT IN ('done', 'failed', 'canceled')
      AND j.state IN ('queued', 'running')
    ORDER BY r.created_at, r.id LIMIT 1`;
  return Option.fromUndefinedOr(rows[0]);
});

export const transitionRequest = (
  id: string,
  input: {
    readonly status: AcquisitionStatus;
    readonly progress?: number;
    readonly trackId?: string | null;
    readonly errorCode?: string | null;
  },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const existing = yield* getRequest(id);
    if (Option.isNone(existing)) return false;
    const current = existing.value;
    const next = yield* planAcquisitionTransition({
      from: current.status,
      to: input.status,
      currentProgress: current.progress,
      ...(input.progress === undefined ? {} : { nextProgress: input.progress }),
    });
    const nextTrackId = input.trackId === undefined ? current.trackId : input.trackId;
    const nextErrorCode = input.errorCode === undefined ? current.errorCode : input.errorCode;
    yield* sql`
      UPDATE acquisition_requests SET
        status = ${next.status},
        progress = ${next.progress},
        track_id = ${nextTrackId},
        error_code = ${nextErrorCode},
        updated_at = ${nowIso()}
      WHERE id = ${id} AND status = ${current.status}`;
    return true;
  });

export const getRequest = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<Row>`${sql.literal(SELECT)} WHERE id = ${id}`;
    return Option.map(Option.fromUndefinedOr(rows[0]), toRequest);
  });

export const listRequests = (input: {
  readonly status: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<Row>`
      ${sql.literal(SELECT)}
      WHERE (${input.status ?? null} IS NULL OR status = ${input.status ?? null})
      ORDER BY created_at DESC, id DESC
      LIMIT ${input.limit} OFFSET ${input.offset}`;
    const total = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM acquisition_requests
      WHERE (${input.status ?? null} IS NULL OR status = ${input.status ?? null})`;
    return {
      items: rows.map(toRequest),
      total: total[0]?.total ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });

export const findDuplicateTrack = (input: {
  readonly title: string;
  readonly artist: string;
  readonly durationMs: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT t.id FROM tracks t
      WHERE t.title = ${input.title} COLLATE NOCASE
        AND (${input.durationMs} = 0 OR ABS(t.duration_ms - ${input.durationMs}) <= 2000)
        AND EXISTS (
          SELECT 1 FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = t.id AND a.name = ${input.artist} COLLATE NOCASE
        )
        AND ${sql.unsafe(trackShown("t"))}
      LIMIT 1`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findAlbumByTitleAndArtist = (input: {
  readonly title: string;
  readonly artist: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT al.id FROM albums al
      WHERE al.title = ${input.title} COLLATE NOCASE
        AND EXISTS (
          SELECT 1 FROM album_artists aa JOIN artists a ON a.id = aa.artist_id
          WHERE aa.album_id = al.id AND a.name = ${input.artist} COLLATE NOCASE
        )
        AND ${sql.unsafe(albumShown("al"))}
      LIMIT 1`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findFirstTrackOfAlbum = (albumId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT t.id FROM tracks t
      WHERE t.album_id = ${albumId} AND ${sql.unsafe(trackShown("t"))}
      ORDER BY t.disc_no, t.track_no LIMIT 1`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findTrackByAlbumAndArtist = (input: {
  readonly album: string;
  readonly artist: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT t.id FROM tracks t JOIN albums al ON al.id = t.album_id
      WHERE al.title = ${input.album} COLLATE NOCASE
        AND EXISTS (
          SELECT 1 FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = t.id AND a.name = ${input.artist} COLLATE NOCASE
        )
        AND NOT EXISTS (SELECT 1 FROM federation_tracks ft WHERE ft.track_id = t.id)
      ORDER BY t.added_at DESC LIMIT 1`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findTrackBySourcePath = (sourcePath: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      id: string;
    }>`SELECT id FROM tracks WHERE source_path = ${sourcePath}`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const getJobId = (requestId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ job_id: string | null }>`
      SELECT job_id FROM acquisition_requests WHERE id = ${requestId}`;
    return Option.fromUndefinedOr(rows[0]);
  });

const decodeStoredBody = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const IDEMPOTENCY_SECONDS = 24 * 60 * 60;

export const getIdempotency = (endpoint: string, key: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      response_body: string;
      status: number;
      request_hash: string;
      created_at: string;
    }>`
      SELECT response_body, status, request_hash, created_at FROM idempotency_keys
      WHERE endpoint = ${endpoint} AND key = ${key}
        AND unixepoch(created_at) > unixepoch('now') - ${IDEMPOTENCY_SECONDS}`;
    return Option.map(Option.fromUndefinedOr(rows[0]), (row) => ({
      status: row.status,
      body: decodeStoredBody(row.response_body),
      requestHash: row.request_hash,
      createdAt: row.created_at,
    }));
  });

export const putIdempotency = <Body>(input: {
  readonly endpoint: string;
  readonly key: string;
  readonly requestHash: string;
  readonly status: number;
  readonly body: Body;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT OR REPLACE INTO idempotency_keys (endpoint, key, request_hash, response_body, status, created_at)
      VALUES (${input.endpoint}, ${input.key}, ${input.requestHash}, ${JSON.stringify(input.body)}, ${input.status}, ${nowIso()})`;
  });

export const claimMediaCache = (input: {
  readonly id: string;
  readonly provider: string;
  readonly providerId: string;
  readonly path: string;
  readonly sizeBytes: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string; path: string; size_bytes: number }>`
      INSERT INTO media_cache (id, provider, provider_id, path, size_bytes, last_accessed_at, expires_at)
      VALUES (${input.id}, ${input.provider}, ${input.providerId}, ${input.path}, ${input.sizeBytes}, ${nowIso()}, NULL)
      ON CONFLICT (provider, provider_id) DO UPDATE SET last_accessed_at = excluded.last_accessed_at
      RETURNING id, path, size_bytes`;
    return rows[0] ?? { id: input.id, path: input.path, size_bytes: input.sizeBytes };
  });

export const findMediaCache = (provider: string, providerId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string; path: string; size_bytes: number }>`
      SELECT id, path, size_bytes FROM media_cache WHERE provider = ${provider} AND provider_id = ${providerId}`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const listMediaCache = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    id: string;
    provider: string;
    provider_id: string;
    path: string;
    size_bytes: number;
    last_accessed_at: string;
    expires_at: string | null;
  }>`
    SELECT id, provider, provider_id, path, size_bytes, last_accessed_at, expires_at
    FROM media_cache ORDER BY last_accessed_at DESC`;
});

export const clearMediaCache = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM media_cache`;
});
