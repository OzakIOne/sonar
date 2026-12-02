import { Clock, Effect } from "effect";
import { SqlClient } from "effect/sql";

export const setTrackFavorite = Effect.fn("setTrackFavorite")(function* (input: {
  readonly userId: string;
  readonly trackId: string;
  readonly favorite: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const tracks = yield* sql<{ id: string }>`SELECT id FROM tracks WHERE id = ${input.trackId}`;
      if (tracks.length === 0) return false;
      if (input.favorite) {
        const now = yield* Clock.currentTimeMillis;
        yield* sql`
          INSERT INTO track_favorites (user_id, track_id, created_at)
          VALUES (${input.userId}, ${input.trackId}, ${new Date(now).toISOString()})
          ON CONFLICT (user_id, track_id) DO NOTHING`;
      } else {
        yield* sql`
          DELETE FROM track_favorites WHERE user_id = ${input.userId} AND track_id = ${input.trackId}`;
      }
      return true;
    }),
  );
});
