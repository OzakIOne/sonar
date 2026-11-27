import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { startJob } from "./library.ts";

export { startJob } from "./library.ts";

interface JobRow {
  readonly id: string;
  readonly kind: string;
  readonly state: string;
  readonly progress: number;
  readonly message: string | null;
  readonly payload: string | null;
  readonly result: string | null;
  readonly error_code: string | null;
  readonly created_at: string;
  readonly started_at: string | null;
  readonly finished_at: string | null;
}

export interface JobDto {
  readonly id: string;
  readonly kind: string;
  readonly state: string;
  readonly progress: number;
  readonly message: string | null;
  readonly payload: unknown;
  readonly result: unknown;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly errorCode: string | null;
}

const parseJson = (value: string | null): unknown => {
  if (value === null) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
};

const toJob = (row: JobRow): JobDto => ({
  id: row.id,
  kind: row.kind,
  state: row.state,
  progress: row.progress,
  message: row.message,
  payload: parseJson(row.payload),
  result: parseJson(row.result),
  createdAt: row.created_at,
  startedAt: row.started_at,
  finishedAt: row.finished_at,
  errorCode: row.error_code,
});

const SELECT = `
  SELECT id, kind, state, progress, message, payload, result, error_code,
         created_at, started_at, finished_at
  FROM jobs`;

export const getJob = (jobId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<JobRow>`${sql.literal(SELECT)} WHERE id = ${jobId}`;
    return Option.map(Option.fromUndefinedOr(rows[0]), toJob);
  });

export const listJobs = (input: {
  readonly state: string | undefined;
  readonly kind: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<JobRow>`
      ${sql.literal(SELECT)}
      WHERE (${input.state ?? null} IS NULL OR state = ${input.state ?? null})
        AND (${input.kind ?? null} IS NULL OR kind = ${input.kind ?? null})
      ORDER BY created_at DESC, id DESC
      LIMIT ${input.limit} OFFSET ${input.offset}`;
    const total = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM jobs
      WHERE (${input.state ?? null} IS NULL OR state = ${input.state ?? null})
        AND (${input.kind ?? null} IS NULL OR kind = ${input.kind ?? null})`;
    return {
      items: rows.map(toJob),
      total: total[0]?.total ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });

export const findRunningScan = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`
    SELECT id FROM jobs WHERE kind = 'scan' AND state IN ('queued', 'running') LIMIT 1`;
  return Option.fromUndefinedOr(rows[0]);
});

export const createScanJob = startJob;

export const recoverInterruptedJobs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE jobs SET state = 'failed', error_code = 'interrupted', finished_at = ${new Date().toISOString()}
    WHERE state IN ('queued', 'running')`;
});
