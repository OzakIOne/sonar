import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRows } from "../db/decode.ts";
import { nowIso } from "../ids.ts";

const AppearanceRow = Schema.Struct({
  theme: Schema.NullOr(Schema.String),
  locale: Schema.NullOr(Schema.String),
});

export interface Appearance {
  readonly theme: string | null;
  readonly locale: string | null;
}

export const readAppearance = Effect.fn("UserAppearance.read")(function* (userId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* decodeRows(
    AppearanceRow,
    yield* sql`SELECT theme, locale FROM user_settings WHERE user_id = ${userId}`,
  );
  const row = rows[0];
  const appearance: Appearance = { theme: row?.theme ?? null, locale: row?.locale ?? null };
  return appearance;
});

export const writeAppearance = Effect.fn("UserAppearance.write")(function* (input: {
  readonly userId: string;
  readonly appearance: Appearance;
}) {
  const sql = yield* SqlClient.SqlClient;
  const updatedAt = nowIso();
  yield* sql`
    INSERT INTO user_settings (user_id, theme, locale, updated_at)
    VALUES (${input.userId}, ${input.appearance.theme}, ${input.appearance.locale}, ${updatedAt})
    ON CONFLICT (user_id) DO UPDATE SET
      theme = excluded.theme,
      locale = excluded.locale,
      updated_at = excluded.updated_at`;
  return input.appearance;
});
