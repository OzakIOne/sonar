import type { SqlClient } from "effect/sql";

const DISLIKED_AT_MOST = 2;

export const dislikedTracks = (input: {
  readonly sql: SqlClient.SqlClient;
  readonly userId: string;
}) => input.sql`
  SELECT track_id FROM track_ratings
  WHERE user_id = ${input.userId} AND rating <= ${DISLIKED_AT_MOST}`;
