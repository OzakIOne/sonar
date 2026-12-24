import { JOB_KINDS, JOB_STATES, type JobKind, type JobState } from "@sonar/contract/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso, uuidv7 } from "../ids.ts";

export { startJob } from "./library.ts";

const JobRowSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(JOB_KINDS),
  state: Schema.Literals(JOB_STATES),
  progress: Schema.Number,
  message: Schema.NullOr(Schema.String),
  payload: Schema.NullOr(Schema.String),
  result: Schema.NullOr(Schema.String),
  error_code: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  started_at: Schema.NullOr(Schema.String),
  finished_at: Schema.NullOr(Schema.String),
});

export interface JobDto {
  readonly id: string;
  readonly kind: JobKind;
  readonly state: JobState;
  readonly progress: number;
  readonly message: string | null;
  readonly payload: Schema.Json;
  readonly result: Schema.Json;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly errorCode: string | null;
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const parseJson = (value: string | null): Schema.Json =>
  value === null ? null : Option.getOrNull(decodeJson(value));

const toJob = (row: typeof JobRowSchema.Type): JobDto => ({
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
    const rows = yield* sql`${sql.literal(SELECT)} WHERE id = ${jobId}`;
    const row = yield* decodeRowOption(JobRowSchema, rows[0]);
    return Option.map(row, toJob);
  });

export const listJobs = (input: {
  readonly state: string | undefined;
  readonly kind: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rawRows = yield* sql`
      ${sql.literal(SELECT)}
      WHERE (${input.state ?? null} IS NULL OR state = ${input.state ?? null})
        AND (${input.kind ?? null} IS NULL OR kind = ${input.kind ?? null})
      ORDER BY created_at DESC, id DESC
      LIMIT ${input.limit} OFFSET ${input.offset}`;
    const rows = yield* decodeRows(JobRowSchema, rawRows);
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

export const findRunningJob = (kind: JobKind) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT id FROM jobs WHERE kind = ${kind} AND state IN ('queued', 'running') LIMIT 1`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const findRunningScan = findRunningJob("scan");

export const claimScanJob = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const timestamp = nowIso();
  const rows = yield* sql<{ id: string }>`
    INSERT INTO jobs (id, kind, state, progress, created_at, started_at)
    SELECT ${uuidv7()}, 'scan', 'running', 0, ${timestamp}, ${timestamp}
    WHERE NOT EXISTS (
      SELECT 1 FROM jobs WHERE kind = 'scan' AND state IN ('queued', 'running')
    )
    RETURNING id`;
  return Option.map(Option.fromUndefinedOr(rows[0]), (row) => row.id);
});

export const recoverInterruptedJobs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const timestamp = nowIso();
  yield* sql`
    UPDATE jobs SET state = 'failed', error_code = 'interrupted', finished_at = ${timestamp}
    WHERE state IN ('queued', 'running')`;
  yield* sql`
    UPDATE acquisition_requests SET status = 'failed', error_code = 'interrupted',
      updated_at = ${timestamp}
    WHERE status NOT IN ('done', 'failed', 'canceled')`;
});
