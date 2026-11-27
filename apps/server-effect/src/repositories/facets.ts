import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

const RawFacet = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  name: Schema.String,
  value_type: Schema.Literals(["enum", "number", "date", "text"]),
  multiple: Schema.Number,
});

export interface Facet {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly valueType: "enum" | "number" | "date" | "text";
  readonly multiple: boolean;
}

export const listFacets = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<typeof RawFacet.Type>`
    SELECT id, key, name, value_type, multiple FROM facets ORDER BY key`;
  const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(RawFacet))(rows);
  return decoded.map((row): Facet => ({
    id: row.id,
    key: row.key,
    name: row.name,
    valueType: row.value_type,
    multiple: row.multiple === 1,
  }));
});
