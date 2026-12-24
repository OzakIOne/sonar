import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { decodeRowOption } from "../db/decode.ts";

const PeerSourceRowSchema = Schema.Struct({
  remote_id: Schema.String,
  url: Schema.String,
  token_enc: Schema.NullOr(Schema.String),
});

export interface FederationPeerSource {
  readonly remoteId: string;
  readonly url: string;
  readonly tokenEnc: string | null;
}

export const findTrackPeerSource = Effect.fn("FederationMedia.findTrackPeerSource")(function* (
  trackId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT ft.remote_id, fp.url,
      CASE WHEN fp.removed_at IS NULL AND fp.status != 'unauthorized' THEN fp.token_enc ELSE NULL END AS token_enc
    FROM federation_tracks ft
    JOIN federation_peers fp ON fp.id = ft.peer_id
    WHERE ft.track_id = ${trackId}
    LIMIT 1`;
  const row = yield* decodeRowOption(PeerSourceRowSchema, rows[0]);
  return Option.map(row, (value) => ({
    remoteId: value.remote_id,
    url: value.url,
    tokenEnc: value.token_enc,
  }));
});
