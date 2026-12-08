import { JOB_KINDS, JOB_STATES, type JobKind, type JobState } from "@sonar/contract/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { startJob } from "./library.ts";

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
  readonly payload: unknown;
  readonly result: unknown;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly errorCode: string | null;
}

const decodeJsonUnknown = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const parseJson = (value: string | null): unknown =>
  value === null ? null : Option.getOrNull(decodeJsonUnknown(value));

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

export const createScanJob = startJob;

export const recoverInterruptedJobs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE jobs SET state = 'failed', error_code = 'interrupted', finished_at = ${new Date().toISOString()}
    WHERE state IN ('queued', 'running')`;
});
