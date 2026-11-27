import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { nowIso, uuidv7 } from "../ids.ts";

export interface ImportStats {
  readonly playlists: number;
  readonly tracks: number;
  readonly resolved: number;
  readonly skipped: number;
}

export interface UnresolvedTrack {
  readonly title: string;
  readonly artist: string;
  readonly album: string | null;
  readonly reason: string;
}

export interface ImportReportDto {
  readonly id: string;
  readonly source: "ytmusic";
  readonly status: string;
  readonly stats: ImportStats;
  readonly reportId: string;
  readonly unresolved: ReadonlyArray<UnresolvedTrack>;
}

interface Row {
  readonly id: string;
  readonly source: "ytmusic";
  readonly status: string;
  readonly stats: string | null;
  readonly report: string | null;
  readonly job_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const emptyStats: ImportStats = { playlists: 0, tracks: 0, resolved: 0, skipped: 0 };

const toReport = (row: Row): ImportReportDto => {
  let stats: ImportStats = emptyStats;
  let unresolved: ReadonlyArray<UnresolvedTrack> = [];
  if (row.stats !== null) {
    try {
      stats = JSON.parse(row.stats) as ImportStats;
    } catch {
      stats = emptyStats;
    }
  }
  if (row.report !== null) {
    try {
      const parsed = JSON.parse(row.report) as { unresolved?: ReadonlyArray<UnresolvedTrack> };
      unresolved = parsed.unresolved ?? [];
    } catch {
      unresolved = [];
    }
  }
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
    const rows = yield* sql<Row>`${sql.literal(SELECT)} WHERE id = ${id}`;
    return Option.map(Option.fromUndefinedOr(rows[0]), toReport);
  });

export const listImports = (input: {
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
      SELECT COUNT(*) AS total FROM imports
      WHERE (${input.status ?? null} IS NULL OR status = ${input.status ?? null})`;
    return {
      items: rows.map(toReport),
      total: total[0]?.total ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });
