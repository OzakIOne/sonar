import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRows } from "../db/decode.ts";
import { nowIso } from "../ids.ts";

const ThemeRow = Schema.Struct({ theme: Schema.NullOr(Schema.String) });

export const readTheme = Effect.fn("UserAppearance.readTheme")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    ThemeRow,
    yield* sql`SELECT theme FROM user_settings WHERE user_id = ${userId}`,
  );
  return rows[0]?.theme ?? null;
});

export const writeTheme = Effect.fn("UserAppearance.writeTheme")(function* (input: {
  readonly userId: string;
  readonly theme: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const updatedAt = nowIso();
  yield* sql`
    INSERT INTO user_settings (user_id, theme, updated_at)
    VALUES (${input.userId}, ${input.theme}, ${updatedAt})
    ON CONFLICT (user_id) DO UPDATE SET theme = excluded.theme, updated_at = excluded.updated_at`;
  return input.theme;
});
