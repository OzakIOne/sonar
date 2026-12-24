import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import type { SqlError } from "effect/sql/SqlError";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { MediaType, Source } from "./types.ts";

export const DownloadKey = Schema.Struct({
  source: Source,
  mediaType: MediaType,
  id: Schema.String,
});
export type DownloadKey = typeof DownloadKey.Type;

export class DownloadDbError extends Schema.TaggedError<
  DownloadDbError,
  { readonly brand: unique symbol }
>()("DownloadDbError", {
  operation: Schema.String,
  message: Schema.String,
}) {}

export interface DownloadDbShape {
  readonly isDownloaded: (key: DownloadKey) => Effect.Effect<boolean, DownloadDbError>;
  readonly markDownloaded: (key: DownloadKey) => Effect.Effect<void, DownloadDbError>;
  readonly removeDownloaded: (key: DownloadKey) => Effect.Effect<void, DownloadDbError>;
  readonly markFailed: (key: DownloadKey) => Effect.Effect<void, DownloadDbError>;
  readonly removeFailed: (key: DownloadKey) => Effect.Effect<number, DownloadDbError>;
  readonly listDownloaded: Effect.Effect<ReadonlyArray<DownloadKey>, DownloadDbError>;
  readonly listFailed: Effect.Effect<ReadonlyArray<DownloadKey>, DownloadDbError>;
  readonly listQuarantined: Effect.Effect<ReadonlyArray<string>, DownloadDbError>;
  readonly clearDownloaded: Effect.Effect<void, DownloadDbError>;
  readonly clearFailed: Effect.Effect<void, DownloadDbError>;
}

const SCHEMA_VERSION = 1;
const KEY_COLUMNS: ReadonlyArray<string> = ["source", "media_type", "id"];
const KEY_SIGNATURE = KEY_COLUMNS.join(",");
const KEY_SIGNATURE_SORTED = [...KEY_COLUMNS].sort().join(",");
const LEGACY_SUFFIX = "_v0_legacy";

type TableName = "downloads" | "failed_downloads";
type LegacyShape = "provider" | "id-only";

interface Quarantine {
  readonly table: string;
  readonly rows: number;
}

const TABLES: ReadonlyArray<TableName> = ["downloads", "failed_downloads"];
const NO_QUARANTINE: ReadonlyArray<Quarantine> = [];
const NO_QUARANTINED_IDS: ReadonlyArray<string> = [];

const ExistsRow = Schema.Struct({ found: Schema.Number });
const UserVersionRow = Schema.Struct({ user_version: Schema.Number });
const ColumnRow = Schema.Struct({ name: Schema.String, pk: Schema.Number });
const TableRow = Schema.Struct({ name: Schema.String });
const KeyRow = Schema.Struct({ source: Source, media_type: MediaType, id: Schema.String });
const QuarantinedRow = Schema.Struct({ id: Schema.String });
const CountRow = Schema.Struct({ count: Schema.Number });
const ChangesRow = Schema.Struct({ changes: Schema.Number });

type Column = typeof ColumnRow.Type;
type KeyRow = typeof KeyRow.Type;

const toKey = (row: KeyRow): DownloadKey => ({
  source: row.source,
  mediaType: row.media_type,
  id: row.id,
});

const sqlError = (operation: string, error: SqlError): DownloadDbError =>
  new DownloadDbError({
    operation,
    message: `streamrip database: ${operation} failed: ${error.message}`,
  });

const withOperation = <A>(
  operation: string,
  effect: Effect.Effect<A, SqlError>,
): Effect.Effect<A, DownloadDbError> =>
  Effect.mapError(effect, (error) => sqlError(operation, error));

const decodeValue = <S extends Schema.Decoder<unknown, never>, V>(input: {
  readonly operation: string;
  readonly schema: S;
  readonly value: V;
}): Effect.Effect<S["Type"], DownloadDbError> =>
  Schema.decodeUnknownEffect(input.schema)(input.value).pipe(
    Effect.mapError(
      (issue) =>
        new DownloadDbError({
          operation: input.operation,
          message: `streamrip database: ${input.operation} returned an unexpected row: ${issue.message}`,
        }),
    ),
  );

interface DecodeRows<S, R> {
  readonly operation: string;
  readonly schema: S;
  readonly rows: ReadonlyArray<R>;
}

const decodeFirst = <S extends Schema.Decoder<unknown, never>, R>(
  input: DecodeRows<S, R>,
): Effect.Effect<S["Type"], DownloadDbError> =>
  decodeValue({ operation: input.operation, schema: input.schema, value: input.rows[0] });

const decodeAll = <S extends Schema.Decoder<unknown, never>, R>(
  input: DecodeRows<S, R>,
): Effect.Effect<ReadonlyArray<S["Type"]>, DownloadDbError> =>
  Schema.decodeUnknownEffect(Schema.Array(input.schema))(input.rows).pipe(
    Effect.mapError(
      (issue) =>
        new DownloadDbError({
          operation: input.operation,
          message: `streamrip database: ${input.operation} returned unexpected rows: ${issue.message}`,
        }),
    ),
  );

const affectedRows = Effect.fn("DownloadDb.affectedRows")(function* <A>(
  operation: string,
  raw: Effect.Effect<A, SqlError>,
) {
  const result = yield* withOperation(operation, raw);
  const decoded = yield* decodeValue({ operation, schema: ChangesRow, value: result });
  return decoded.changes;
});

const sortedColumnsOf = (columns: ReadonlyArray<Column>): string =>
  columns
    .map((column) => column.name)
    .sort()
    .join(",");

const keyColumnsOf = (columns: ReadonlyArray<Column>): string =>
  [...columns]
    .filter((column) => column.pk > 0)
    .sort((left, right) => left.pk - right.pk)
    .map((column) => column.name)
    .join(",");

const legacyShapeOf = (columns: ReadonlyArray<Column>): LegacyShape | null => {
  const names = sortedColumnsOf(columns);
  if (names === KEY_SIGNATURE_SORTED) return "provider";
  if (names === "id") return "id-only";
  return null;
};

const readVersion = Effect.fn("DownloadDb.readVersion")(function* (sql: SqlClient.SqlClient) {
  const rows = yield* withOperation("migrate", sql`PRAGMA user_version`);
  const row = yield* decodeFirst({ operation: "migrate", schema: UserVersionRow, rows });
  return row.user_version;
});

const tableExists = Effect.fn("DownloadDb.tableExists")(function* (input: {
  readonly sql: SqlClient.SqlClient;
  readonly table: string;
  readonly operation: string;
}) {
  const { sql, table, operation } = input;
  const rows = yield* withOperation(
    operation,
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${table}`,
  );
  const tables = yield* decodeAll({ operation, schema: TableRow, rows });
  return tables.length > 0;
});

const countRows = Effect.fn("DownloadDb.countRows")(function* (input: {
  readonly sql: SqlClient.SqlClient;
  readonly table: string;
  readonly operation: string;
}) {
  const { sql, table, operation } = input;
  const rows = yield* withOperation(operation, sql`SELECT COUNT(*) AS count FROM ${sql(table)}`);
  const row = yield* decodeFirst({ operation, schema: CountRow, rows });
  return row.count;
});

const tableColumns = Effect.fn("DownloadDb.tableColumns")(function* (
  sql: SqlClient.SqlClient,
  table: TableName,
) {
  const rows = yield* withOperation("migrate", sql`PRAGMA table_info(${sql.literal(table)})`);
  return yield* decodeAll({ operation: "migrate", schema: ColumnRow, rows });
});

const createTable = (sql: SqlClient.SqlClient, table: TableName) =>
  withOperation(
    "migrate",
    sql`
      CREATE TABLE ${sql(table)} (
        source TEXT NOT NULL,
        media_type TEXT NOT NULL,
        id TEXT NOT NULL,
        PRIMARY KEY (source, media_type, id)
      )
    `,
  );

const copyLegacyRows = (input: {
  readonly sql: SqlClient.SqlClient;
  readonly table: TableName;
  readonly legacy: string;
}) => {
  const { sql, table, legacy } = input;
  return withOperation(
    "migrate",
    sql`
      INSERT INTO ${sql(table)} (source, media_type, id)
      SELECT source, media_type, id FROM ${sql(legacy)}
    `,
  );
};

const upgradeTable = Effect.fn("DownloadDb.upgradeTable")(function* (input: {
  readonly sql: SqlClient.SqlClient;
  readonly table: TableName;
  readonly legacyShapes: ReadonlyArray<LegacyShape>;
}) {
  const { sql, table, legacyShapes } = input;
  const columns = yield* tableColumns(sql, table);
  if (columns.length === 0) {
    yield* createTable(sql, table);
    return NO_QUARANTINE;
  }
  if (keyColumnsOf(columns) === KEY_SIGNATURE) return NO_QUARANTINE;

  const shape = legacyShapeOf(columns);
  if (shape === null || !legacyShapes.includes(shape)) {
    return yield* Effect.fail(
      new DownloadDbError({
        operation: "migrate",
        message: `streamrip database: ${table} has an unexpected v0 shape (${sortedColumnsOf(columns)})`,
      }),
    );
  }

  const legacy = `${table}${LEGACY_SUFFIX}`;
  if (yield* tableExists({ sql, table: legacy, operation: "migrate" })) {
    return yield* Effect.fail(
      new DownloadDbError({
        operation: "migrate",
        message: `streamrip database: ${table} and ${legacy} both exist, refusing to guess which rows to keep`,
      }),
    );
  }

  yield* withOperation("migrate", sql`ALTER TABLE ${sql(table)} RENAME TO ${sql(legacy)}`);
  yield* createTable(sql, table);
  switch (shape) {
    case "provider": {
      yield* copyLegacyRows({ sql, table, legacy });
      yield* withOperation("migrate", sql`DROP TABLE ${sql(legacy)}`);
      return NO_QUARANTINE;
    }
    case "id-only": {
      const rows = yield* countRows({ sql, table: legacy, operation: "migrate" });
      return rows === 0 ? NO_QUARANTINE : [{ table: legacy, rows }];
    }
  }
});

const migrate = Effect.fn("DownloadDb.migrate")(function* (sql: SqlClient.SqlClient) {
  const version = yield* readVersion(sql);
  if (version === SCHEMA_VERSION) return NO_QUARANTINE;
  if (version > SCHEMA_VERSION) {
    return yield* Effect.fail(
      new DownloadDbError({
        operation: "migrate",
        message: `streamrip database: schema version ${version} is newer than the supported version ${SCHEMA_VERSION}`,
      }),
    );
  }

  const downloads = yield* upgradeTable({
    sql,
    table: "downloads",
    legacyShapes: ["provider", "id-only"],
  });
  const failed = yield* upgradeTable({
    sql,
    table: "failed_downloads",
    legacyShapes: ["provider"],
  });
  yield* withOperation(
    "migrate",
    sql`PRAGMA user_version = ${sql.literal(String(SCHEMA_VERSION))}`,
  );
  return [...downloads, ...failed];
});

const logQuarantine = (quarantine: Quarantine) =>
  Effect.logInfo(
    "database.migration_quarantined",
    `${quarantine.table}: ${quarantine.rows} ${quarantine.rows === 1 ? "row" : "rows"} without a source or media type`,
  );

const applyMigrations = Effect.fn("DownloadDb.applyMigrations")(function* (
  sql: SqlClient.SqlClient,
) {
  if ((yield* readVersion(sql)) === SCHEMA_VERSION) return;
  const quarantined = yield* sql
    .withTransaction(migrate(sql))
    .pipe(
      Effect.mapError((error) =>
        error._tag === "DownloadDbError" ? error : sqlError("migrate", error),
      ),
    );
  yield* Effect.forEach(quarantined, logQuarantine, { discard: true, concurrency: 1 });
});

const quarantinedIds = Effect.fn("DownloadDb.quarantinedIds")(function* (input: {
  readonly sql: SqlClient.SqlClient;
  readonly table: TableName;
}) {
  const { sql, table } = input;
  const legacy = `${table}${LEGACY_SUFFIX}`;
  const exists = yield* tableExists({ sql, table: legacy, operation: "listQuarantined" });
  if (!exists) return NO_QUARANTINED_IDS;
  const rows = yield* withOperation(
    "listQuarantined",
    sql`SELECT id FROM ${sql(legacy)} ORDER BY id`,
  );
  const decoded = yield* decodeAll({ operation: "listQuarantined", schema: QuarantinedRow, rows });
  return decoded.map((row) => row.id);
});

const emptyDb: DownloadDbShape = {
  isDownloaded: () => Effect.succeed(false),
  markDownloaded: () => Effect.void,
  removeDownloaded: () => Effect.void,
  markFailed: () => Effect.void,
  removeFailed: () => Effect.succeed(0),
  listDownloaded: Effect.succeed([]),
  listFailed: Effect.succeed([]),
  listQuarantined: Effect.succeed([]),
  clearDownloaded: Effect.void,
  clearFailed: Effect.void,
};

export class DownloadDb extends Context.Service<DownloadDb, DownloadDbShape>()(
  "streamrip/DownloadDb",
) {
  static Disabled = Layer.succeed(DownloadDb, emptyDb);

  static Live = (
    dbPath: string,
    options: { readonly downloads?: boolean; readonly failed?: boolean } = {},
  ) =>
    Layer.effect(
      DownloadDb,
      Effect.gen(function* () {
        const downloadsEnabled = options.downloads ?? true;
        const failedEnabled = options.failed ?? true;
        const sql = yield* SqlClient.SqlClient;
        yield* applyMigrations(sql);

        return DownloadDb.of({
          isDownloaded: Effect.fn("DownloadDb.isDownloaded")(function* (key: DownloadKey) {
            if (!downloadsEnabled) return false;
            const rows = yield* withOperation(
              "isDownloaded",
              sql`
                SELECT EXISTS(
                  SELECT 1 FROM downloads
                  WHERE source = ${key.source} AND media_type = ${key.mediaType} AND id = ${key.id}
                ) AS found
              `,
            );
            const row = yield* decodeFirst({ operation: "isDownloaded", schema: ExistsRow, rows });
            return row.found > 0;
          }),
          markDownloaded: Effect.fn("DownloadDb.markDownloaded")(function* (key: DownloadKey) {
            if (!downloadsEnabled) return;
            yield* withOperation(
              "markDownloaded",
              sql`
                INSERT OR IGNORE INTO downloads (source, media_type, id)
                VALUES (${key.source}, ${key.mediaType}, ${key.id})
              `,
            );
          }),
          removeDownloaded: Effect.fn("DownloadDb.removeDownloaded")(function* (key: DownloadKey) {
            if (!downloadsEnabled) return;
            yield* withOperation(
              "removeDownloaded",
              sql`
                DELETE FROM downloads
                WHERE source = ${key.source} AND media_type = ${key.mediaType} AND id = ${key.id}
              `,
            );
          }),
          markFailed: Effect.fn("DownloadDb.markFailed")(function* (key: DownloadKey) {
            if (!failedEnabled) return;
            yield* withOperation(
              "markFailed",
              sql`
                INSERT OR IGNORE INTO failed_downloads (source, media_type, id)
                VALUES (${key.source}, ${key.mediaType}, ${key.id})
              `,
            );
          }),
          removeFailed: Effect.fn("DownloadDb.removeFailed")(function* (key: DownloadKey) {
            if (!failedEnabled) return 0;
            return yield* affectedRows(
              "removeFailed",
              sql`
                DELETE FROM failed_downloads
                WHERE source = ${key.source} AND media_type = ${key.mediaType} AND id = ${key.id}
              `.raw,
            );
          }),
          listDownloaded: Effect.gen(function* () {
            if (!downloadsEnabled) return [];
            const rows = yield* withOperation(
              "listDownloaded",
              sql`SELECT source, media_type, id FROM downloads ORDER BY source, media_type, id`,
            );
            const decoded = yield* decodeAll({ operation: "listDownloaded", schema: KeyRow, rows });
            return decoded.map(toKey);
          }).pipe(Effect.withSpan("DownloadDb.listDownloaded")),
          listFailed: Effect.gen(function* () {
            if (!failedEnabled) return [];
            const rows = yield* withOperation(
              "listFailed",
              sql`SELECT source, media_type, id FROM failed_downloads ORDER BY source, media_type, id`,
            );
            const decoded = yield* decodeAll({ operation: "listFailed", schema: KeyRow, rows });
            return decoded.map(toKey);
          }).pipe(Effect.withSpan("DownloadDb.listFailed")),
          listQuarantined: Effect.gen(function* () {
            const ids = yield* Effect.forEach(TABLES, (table) => quarantinedIds({ sql, table }), {
              concurrency: 1,
            });
            return ids.flat();
          }).pipe(Effect.withSpan("DownloadDb.listQuarantined")),
          clearDownloaded: Effect.gen(function* () {
            if (!downloadsEnabled) return;
            yield* withOperation("clearDownloaded", sql`DELETE FROM downloads`);
          }).pipe(Effect.withSpan("DownloadDb.clearDownloaded")),
          clearFailed: Effect.gen(function* () {
            if (!failedEnabled) return;
            yield* withOperation("clearFailed", sql`DELETE FROM failed_downloads`);
          }).pipe(Effect.withSpan("DownloadDb.clearFailed")),
        });
      }),
    ).pipe(Layer.provide(SqliteClient.layer({ filename: dbPath })));
}
