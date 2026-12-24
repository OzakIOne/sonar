import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRows } from "../db/decode.ts";
import { nowIso } from "../ids.ts";

const SettingRow = Schema.Struct({ key: Schema.String, value: Schema.String });

const decodeFolders = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

const LIBRARY_PATH_KEYS = ["inbox_dir", "library_dir", "library_folders"];

export interface StoredLibraryPaths {
  readonly inboxDir: string | undefined;
  readonly libraryDir: string | undefined;
  readonly folders: ReadonlyArray<string> | undefined;
}

export const readLibraryPaths = Effect.fn("ServerSettings.readLibraryPaths")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    SettingRow,
    yield* sql`SELECT key, value FROM server_settings WHERE ${sql.in("key", LIBRARY_PATH_KEYS)}`,
  );
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const folders = values.get("library_folders");
  return {
    inboxDir: values.get("inbox_dir"),
    libraryDir: values.get("library_dir"),
    folders: folders === undefined ? undefined : Option.getOrUndefined(decodeFolders(folders)),
  } satisfies StoredLibraryPaths;
});

const upsertSetting = Effect.fn("ServerSettings.upsert")(function* (input: {
  readonly key: string;
  readonly value: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const updatedAt = nowIso();
  yield* sql`
    INSERT INTO server_settings (key, value, updated_at)
    VALUES (${input.key}, ${input.value}, ${updatedAt})
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;
});

export const writeLibraryPaths = Effect.fn("ServerSettings.writeLibraryPaths")(function* (
  input: StoredLibraryPaths,
) {
  const sql = yield* SqlClient.SqlClient;
  const entries = [
    { key: "inbox_dir", value: input.inboxDir },
    { key: "library_dir", value: input.libraryDir },
    {
      key: "library_folders",
      value: input.folders === undefined ? undefined : JSON.stringify(input.folders),
    },
  ].flatMap((entry) => (entry.value === undefined ? [] : [{ key: entry.key, value: entry.value }]));
  yield* sql.withTransaction(Effect.forEach(entries, upsertSetting, { discard: true }));
});

export const readSettings = Effect.fn("ServerSettings.read")(function* (
  keys: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    SettingRow,
    yield* sql`SELECT key, value FROM server_settings WHERE ${sql.in("key", keys)}`,
  );
  return new Map(rows.map((row) => [row.key, row.value]));
});

export const replaceSettings = Effect.fn("ServerSettings.replace")(function* (input: {
  readonly keys: ReadonlyArray<string>;
  readonly entries: ReadonlyArray<{ readonly key: string; readonly value: string }>;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`DELETE FROM server_settings WHERE ${sql.in("key", input.keys)}`;
      yield* Effect.forEach(input.entries, upsertSetting, { discard: true });
    }),
  );
});
