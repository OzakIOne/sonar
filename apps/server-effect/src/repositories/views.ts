import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption, decodeRows } from "../db/decode.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import { validateQuery } from "../library/query.ts";

export interface SavedView {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  readonly query: string;
  readonly sort: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const ViewRowSchema = Schema.Struct({
  id: Schema.String,
  owner_id: Schema.String,
  name: Schema.String,
  query: Schema.String,
  sort: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
});

const toView = (row: typeof ViewRowSchema.Type): SavedView => ({
  id: row.id,
  ownerId: row.owner_id,
  name: row.name,
  query: row.query,
  sort: row.sort,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const listViews = (ownerId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rawRows = yield* sql`
      SELECT id, owner_id, name, query, sort, created_at, updated_at
      FROM saved_views WHERE owner_id = ${ownerId}
      ORDER BY name COLLATE NOCASE`;
    const rows = yield* decodeRows(ViewRowSchema, rawRows);
    return rows.map(toView);
  });

export const getView = (ownerId: string, viewId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT id, owner_id, name, query, sort, created_at, updated_at
      FROM saved_views WHERE id = ${viewId} AND owner_id = ${ownerId}`;
    const row = yield* decodeRowOption(ViewRowSchema, rows[0]);
    return Option.map(row, toView);
  });

export const createView = (input: {
  readonly ownerId: string;
  readonly name: string;
  readonly query: string;
  readonly sort: string | null;
}) =>
  Effect.gen(function* () {
    yield* validateQuery({ query: input.query, userId: input.ownerId });
    const sql = yield* SqlClient.SqlClient;
    const id = uuidv7();
    const timestamp = nowIso();
    yield* sql`
      INSERT INTO saved_views (id, owner_id, name, query, sort, created_at, updated_at)
      VALUES (${id}, ${input.ownerId}, ${input.name}, ${input.query}, ${input.sort}, ${timestamp}, ${timestamp})`;
    const created = yield* getView(input.ownerId, id);
    return created;
  });

export const updateView = (input: {
  readonly ownerId: string;
  readonly viewId: string;
  readonly name: string | undefined;
  readonly query: string | undefined;
  readonly sort: string | null | undefined;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const existing = yield* getView(input.ownerId, input.viewId);
        if (Option.isNone(existing)) return Option.none<SavedView>();
        if (input.query !== undefined && input.query !== existing.value.query) {
          yield* validateQuery({ query: input.query, userId: input.ownerId });
        }
        yield* sql`
          UPDATE saved_views SET
            name = ${input.name ?? existing.value.name},
            query = ${input.query ?? existing.value.query},
            sort = ${input.sort === undefined ? existing.value.sort : input.sort},
            updated_at = ${nowIso()}
          WHERE id = ${input.viewId} AND owner_id = ${input.ownerId}`;
        return yield* getView(input.ownerId, input.viewId);
      }),
    );
  });

export const deleteView = (ownerId: string, viewId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT id FROM saved_views WHERE id = ${viewId} AND owner_id = ${ownerId}`;
    if (rows.length === 0) return false;
    yield* sql`DELETE FROM saved_views WHERE id = ${viewId} AND owner_id = ${ownerId}`;
    return true;
  });
