import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { SqliteClient } from "@effect/sql-sqlite-node";

export interface FailedDownload {
  readonly source: string;
  readonly mediaType: string;
  readonly id: string;
}

export interface DownloadDbShape {
  readonly isDownloaded: (id: string) => Effect.Effect<boolean, unknown>;
  readonly markDownloaded: (id: string) => Effect.Effect<void, unknown>;
  readonly removeDownloaded: (id: string) => Effect.Effect<void, unknown>;
  readonly markFailed: (
    source: string,
    mediaType: string,
    id: string,
  ) => Effect.Effect<void, unknown>;
  readonly removeFailed: (id: string) => Effect.Effect<void, unknown>;
  readonly listDownloaded: Effect.Effect<ReadonlyArray<string>, unknown>;
  readonly listFailed: Effect.Effect<ReadonlyArray<FailedDownload>, unknown>;
  readonly clearDownloaded: Effect.Effect<void, unknown>;
  readonly clearFailed: Effect.Effect<void, unknown>;
}

const ExistsRow = Schema.Struct({ found: Schema.Number });
const DownloadedRow = Schema.Struct({ id: Schema.String });
const FailedRow = Schema.Struct({
  source: Schema.String,
  media_type: Schema.String,
  id: Schema.String,
});

const decodeFirst = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  rows: ReadonlyArray<unknown>,
): Effect.Effect<S["Type"], unknown> =>
  Schema.decodeUnknownEffect(schema)(rows[0]).pipe(
    Effect.mapError((issue) => new Error(`streamrip database: ${issue.message}`)),
  );

const decodeAll = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  rows: ReadonlyArray<unknown>,
): Effect.Effect<ReadonlyArray<S["Type"]>, unknown> =>
  Schema.decodeUnknownEffect(Schema.Array(schema))(rows).pipe(
    Effect.mapError((issue) => new Error(`streamrip database: ${issue.message}`)),
  );

const emptyDb: DownloadDbShape = {
  isDownloaded: () => Effect.succeed(false),
  markDownloaded: () => Effect.void,
  removeDownloaded: () => Effect.void,
  markFailed: () => Effect.void,
  removeFailed: () => Effect.void,
  listDownloaded: Effect.succeed([]),
  listFailed: Effect.succeed([]),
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
        yield* sql`
          CREATE TABLE IF NOT EXISTS downloads (
            id TEXT PRIMARY KEY NOT NULL
          )
        `;
        yield* sql`
          CREATE TABLE IF NOT EXISTS failed_downloads (
            source TEXT NOT NULL,
            media_type TEXT NOT NULL,
            id TEXT PRIMARY KEY NOT NULL
          )
        `;

        return DownloadDb.of({
          isDownloaded: (id) =>
            downloadsEnabled
              ? sql`SELECT EXISTS(SELECT 1 FROM downloads WHERE id = ${id}) AS found`.pipe(
                  Effect.flatMap((rows) => decodeFirst(ExistsRow, rows)),
                  Effect.map((row) => row.found > 0),
                )
              : Effect.succeed(false),
          markDownloaded: (id) =>
            downloadsEnabled
              ? sql`INSERT OR IGNORE INTO downloads (id) VALUES (${id})`.pipe(Effect.asVoid)
              : Effect.void,
          removeDownloaded: (id) =>
            downloadsEnabled
              ? sql`DELETE FROM downloads WHERE id = ${id}`.pipe(Effect.asVoid)
              : Effect.void,
          markFailed: (source, mediaType, id) =>
            failedEnabled
              ? sql`
              INSERT INTO failed_downloads (source, media_type, id)
              VALUES (${source}, ${mediaType}, ${id})
              ON CONFLICT(id) DO UPDATE SET source = excluded.source, media_type = excluded.media_type
            `.pipe(Effect.asVoid)
              : Effect.void,
          removeFailed: (id) =>
            failedEnabled
              ? sql`DELETE FROM failed_downloads WHERE id = ${id}`.pipe(Effect.asVoid)
              : Effect.void,
          listDownloaded: downloadsEnabled
            ? sql`SELECT id FROM downloads ORDER BY id`.pipe(
                Effect.flatMap((rows) => decodeAll(DownloadedRow, rows)),
                Effect.map((rows) => rows.map((row) => row.id)),
              )
            : Effect.succeed([]),
          listFailed: failedEnabled
            ? sql`SELECT source, media_type, id FROM failed_downloads ORDER BY id`.pipe(
                Effect.flatMap((rows) => decodeAll(FailedRow, rows)),
                Effect.map((rows) =>
                  rows.map((row) => ({
                    source: row.source,
                    mediaType: row.media_type,
                    id: row.id,
                  })),
                ),
              )
            : Effect.succeed([]),
          clearDownloaded: downloadsEnabled
            ? sql`DELETE FROM downloads`.pipe(Effect.asVoid)
            : Effect.void,
          clearFailed: failedEnabled
            ? sql`DELETE FROM failed_downloads`.pipe(Effect.asVoid)
            : Effect.void,
        });
      }),
    ).pipe(Layer.provide(SqliteClient.layer({ filename: dbPath })));
}
