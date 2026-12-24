import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { nowIso } from "../ids.ts";

export type FederationPeerStatus = "pending" | "online" | "offline" | "unauthorized";

export interface FederationPeerView {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly status: FederationPeerStatus;
  readonly tracks: number;
  readonly duplicates: number;
  readonly lastSeenAt: string | null;
}

export interface FederationPeerRecord {
  readonly id: string;
  readonly serverId: string;
  readonly name: string;
  readonly url: string;
  readonly tokenEnc: string | null;
  readonly status: FederationPeerStatus;
  readonly revision: string | null;
  readonly lastSeenAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly removedAt: string | null;
}

export interface FederationTrackMapping {
  readonly trackId: string;
  readonly remoteId: string;
  readonly fingerprint: string;
  readonly albumId: string | null;
}

export interface ImportedTrackWrite {
  readonly id: string;
  readonly title: string;
  readonly albumId: string | null;
  readonly trackNo: number | null;
  readonly discNo: number | null;
  readonly durationMs: number;
  readonly path: string;
  readonly contentHash: string | null;
  readonly format: string;
  readonly bitRate: number | null;
  readonly sampleRate: number | null;
  readonly channels: number | null;
  readonly sizeBytes: number | null;
  readonly explicit: boolean;
  readonly releaseDate: string | null;
  readonly loudnessLufs: number | null;
  readonly loudnessPeakDb: number | null;
}

const peerViewSelect = `
  SELECT
    p.id,
    p.name,
    p.url,
    p.status,
    p.last_seen_at AS "lastSeenAt",
    (SELECT COUNT(*) FROM federation_tracks ft
      WHERE ft.peer_id = p.id AND ft.listed = 1) AS tracks,
    (SELECT COUNT(*) FROM federation_tracks ft
      WHERE ft.peer_id = p.id AND ft.listed = 1 AND ft.content_hash IS NOT NULL
        AND (
          EXISTS (
            SELECT 1 FROM tracks local
            WHERE local.content_hash = ft.content_hash AND local.missing = 0
              AND NOT EXISTS (SELECT 1 FROM federation_tracks lft WHERE lft.track_id = local.id)
          )
          OR EXISTS (
            SELECT 1 FROM federation_tracks other
            JOIN federation_peers op ON op.id = other.peer_id
            WHERE other.peer_id <> ft.peer_id AND other.listed = 1
              AND other.content_hash = ft.content_hash
              AND op.status = 'online' AND op.removed_at IS NULL
              AND (op.created_at < p.created_at OR (op.created_at = p.created_at AND op.rowid < p.rowid))
          )
        )
    ) AS duplicates
  FROM federation_peers p
  WHERE p.removed_at IS NULL`;

export const listActivePeerIds = Effect.fn("FederationPeers.listActiveIds")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`
    SELECT id FROM federation_peers WHERE removed_at IS NULL ORDER BY created_at, id`;
  return rows.map((row) => row.id);
});

export const listActivePeers = Effect.fn("FederationPeers.listActive")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.unsafe<FederationPeerView>(`${peerViewSelect} ORDER BY p.created_at, p.id`);
});

export const getActivePeerView = Effect.fn("FederationPeers.getActiveView")(function* (
  peerId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql.unsafe<FederationPeerView>(`${peerViewSelect} AND p.id = ?`, [peerId]);
  return Option.fromUndefinedOr(rows[0]);
});

export const findActivePeerById = Effect.fn("FederationPeers.findActiveById")(function* (
  peerId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<FederationPeerRecord>`
    SELECT id, server_id AS "serverId", name, url, token_enc AS "tokenEnc", status, revision,
      last_seen_at AS "lastSeenAt", created_at AS "createdAt", updated_at AS "updatedAt",
      removed_at AS "removedAt"
    FROM federation_peers WHERE id = ${peerId} AND removed_at IS NULL`;
  return Option.fromUndefinedOr(rows[0]);
});

export const findPeerByServerId = Effect.fn("FederationPeers.findByServerId")(function* (
  serverId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<FederationPeerRecord>`
    SELECT id, server_id AS "serverId", name, url, token_enc AS "tokenEnc", status, revision,
      last_seen_at AS "lastSeenAt", created_at AS "createdAt", updated_at AS "updatedAt",
      removed_at AS "removedAt"
    FROM federation_peers WHERE server_id = ${serverId}`;
  return Option.fromUndefinedOr(rows[0]);
});

export const insertPeer = Effect.fn("FederationPeers.insert")(function* (input: {
  readonly id: string;
  readonly serverId: string;
  readonly name: string;
  readonly url: string;
  readonly tokenEnc: string;
  readonly createdAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    INSERT INTO federation_peers (
      id, server_id, name, url, token_enc, status, revision, last_seen_at,
      created_at, updated_at, removed_at
    ) VALUES (
      ${input.id}, ${input.serverId}, ${input.name}, ${input.url}, ${input.tokenEnc},
      'pending', NULL, NULL, ${input.createdAt}, ${input.createdAt}, NULL
    )
    ON CONFLICT (server_id) DO NOTHING
    RETURNING id`;
  return rows.length > 0;
});

export const revivePeer = Effect.fn("FederationPeers.revive")(function* (input: {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly tokenEnc: string;
  readonly updatedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    UPDATE federation_peers SET
      name = ${input.name},
      url = ${input.url},
      token_enc = ${input.tokenEnc},
      status = 'pending',
      revision = NULL,
      last_seen_at = NULL,
      removed_at = NULL,
      updated_at = ${input.updatedAt}
    WHERE id = ${input.id} AND removed_at IS NOT NULL
    RETURNING id`;
  return rows.length > 0;
});

export const markPeerOnline = Effect.fn("FederationPeers.markOnline")(function* (input: {
  readonly id: string;
  readonly revision: string;
  readonly lastSeenAt: string;
  readonly updatedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE federation_peers SET
      status = 'online',
      revision = ${input.revision},
      last_seen_at = ${input.lastSeenAt},
      updated_at = ${input.updatedAt}
    WHERE id = ${input.id}`;
});

export const markPeerStatus = Effect.fn("FederationPeers.markStatus")(function* (input: {
  readonly id: string;
  readonly status: FederationPeerStatus;
  readonly updatedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE federation_peers SET status = ${input.status}, updated_at = ${input.updatedAt}
    WHERE id = ${input.id}`;
});

export const resetPeersAtStartup = Effect.fn("FederationPeers.resetAtStartup")(function* (
  updatedAt: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE federation_peers SET status = 'pending', updated_at = ${updatedAt}
    WHERE removed_at IS NULL AND status = 'online'`;
});

export const removePeer = Effect.fn("FederationPeers.remove")(function* (input: {
  readonly id: string;
  readonly updatedAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    UPDATE federation_peers SET token_enc = NULL, removed_at = ${input.updatedAt},
      updated_at = ${input.updatedAt}
    WHERE id = ${input.id} AND removed_at IS NULL RETURNING id`;
  return rows.length > 0;
});

export const getPeerTrackMappings = Effect.fn("FederationPeers.trackMappings")(function* (
  peerId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<FederationTrackMapping>`
    SELECT ft.track_id AS "trackId", ft.remote_id AS "remoteId", ft.fingerprint,
      t.album_id AS "albumId"
    FROM federation_tracks ft JOIN tracks t ON t.id = ft.track_id
    WHERE ft.peer_id = ${peerId}`;
});

export const markListedPeerTracks = Effect.fn("FederationPeers.markListedTracks")(
  function* (input: { readonly peerId: string; readonly remoteIds: ReadonlyArray<string> }) {
    const sql = yield* SqlClient.SqlClient;
    const remoteIds = JSON.stringify(input.remoteIds);
    yield* sql`
    UPDATE federation_tracks SET listed = 1 - listed
    WHERE peer_id = ${input.peerId}
      AND listed <> (remote_id IN (SELECT value FROM json_each(${remoteIds})))`;
  },
);

export const insertFederationTrack = Effect.fn("FederationPeers.insertTrack")(function* (input: {
  readonly trackId: string;
  readonly peerId: string;
  readonly remoteId: string;
  readonly contentHash: string | null;
  readonly fingerprint: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO federation_tracks (track_id, peer_id, remote_id, content_hash, fingerprint, listed)
    VALUES (${input.trackId}, ${input.peerId}, ${input.remoteId}, ${input.contentHash},
      ${input.fingerprint}, 0)`;
});

export const updateFederationTrack = Effect.fn("FederationPeers.updateTrack")(function* (input: {
  readonly trackId: string;
  readonly contentHash: string | null;
  readonly fingerprint: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE federation_tracks SET content_hash = ${input.contentHash},
      fingerprint = ${input.fingerprint}
    WHERE track_id = ${input.trackId}`;
});

export const insertImportedTrack = Effect.fn("FederationPeers.insertImportedTrack")(function* (
  track: ImportedTrackWrite,
) {
  const sql = yield* SqlClient.SqlClient;
  const timestamp = nowIso();
  yield* sql`
    INSERT INTO tracks (
      id, title, album_id, track_no, disc_no, duration_ms, path,
      source_path, source_mtime, source_size, content_hash, missing, format,
      bit_rate, sample_rate, channels, loudness_lufs, loudness_peak_db, size_bytes,
      isrc, mbid, explicit, release_date, added_at, updated_at
    ) VALUES (
      ${track.id}, ${track.title}, ${track.albumId}, ${track.trackNo}, ${track.discNo},
      ${track.durationMs}, ${track.path}, NULL, NULL, NULL, ${track.contentHash}, 1, ${track.format},
      ${track.bitRate}, ${track.sampleRate}, ${track.channels}, ${track.loudnessLufs},
      ${track.loudnessPeakDb}, ${track.sizeBytes}, NULL, NULL, ${track.explicit ? 1 : 0},
      ${track.releaseDate}, ${timestamp}, ${timestamp}
    )`;
});

export const updateImportedTrack = Effect.fn("FederationPeers.updateImportedTrack")(function* (
  track: ImportedTrackWrite,
) {
  const sql = yield* SqlClient.SqlClient;
  const timestamp = nowIso();
  yield* sql`
    UPDATE tracks SET
      title = ${track.title}, album_id = ${track.albumId}, track_no = ${track.trackNo},
      disc_no = ${track.discNo}, duration_ms = ${track.durationMs}, path = ${track.path},
      source_path = NULL, source_mtime = NULL, source_size = NULL,
      content_hash = ${track.contentHash}, format = ${track.format},
      bit_rate = ${track.bitRate}, sample_rate = ${track.sampleRate},
      channels = ${track.channels}, loudness_lufs = ${track.loudnessLufs},
      loudness_peak_db = ${track.loudnessPeakDb}, size_bytes = ${track.sizeBytes},
      isrc = NULL, mbid = NULL, explicit = ${track.explicit ? 1 : 0},
      release_date = ${track.releaseDate}, updated_at = ${timestamp}
    WHERE id = ${track.id}`;
});

export const deleteTrackArtists = Effect.fn("FederationPeers.deleteTrackArtists")(function* (
  trackId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM track_artists WHERE track_id = ${trackId}`;
});

export const recomputeFederationAvailability = Effect.fn("FederationPeers.recomputeAvailability")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
    UPDATE tracks SET missing = wanted.missing
    FROM (
      SELECT ft.track_id, CASE
        WHEN ft.listed = 1
          AND p.status = 'online'
          AND p.removed_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM tracks local
            WHERE local.content_hash = ft.content_hash
              AND local.missing = 0
              AND NOT EXISTS (SELECT 1 FROM federation_tracks lft WHERE lft.track_id = local.id)
          )
          AND NOT EXISTS (
            SELECT 1 FROM federation_tracks other
            JOIN federation_peers op ON op.id = other.peer_id
            WHERE other.peer_id <> ft.peer_id
              AND other.listed = 1
              AND other.content_hash = ft.content_hash
              AND op.status = 'online'
              AND op.removed_at IS NULL
              AND (op.created_at < p.created_at
                OR (op.created_at = p.created_at AND op.rowid < p.rowid))
          )
        THEN 0 ELSE 1 END AS missing
      FROM federation_tracks ft
      JOIN federation_peers p ON p.id = ft.peer_id
    ) AS wanted
    WHERE tracks.id = wanted.track_id AND tracks.missing <> wanted.missing`;
  },
);
