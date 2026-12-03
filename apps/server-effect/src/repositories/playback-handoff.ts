import { randomBytes } from "node:crypto";
import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { hashToken } from "../auth/tokens.ts";
import { httpError } from "../http/problem.ts";
import { uuidv7 } from "../ids.ts";

export const OFFER_TTL_MS = 60_000;
export const PENDING_TTL_MS = 15_000;
export const RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_SNAPSHOT_TRACKS = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID_RE.test(value);

export interface PlaybackSnapshot {
  readonly trackIds: readonly string[];
  readonly currentIndex: number;
  readonly positionMs: number;
  readonly wasPlaying: boolean;
}

export interface PlaybackPlayerRow {
  readonly id: string;
  readonly user_id: string;
  readonly session_id: string | null;
  readonly name: string;
  readonly proof_hash: string;
  readonly created_at: string;
}

interface PlaybackOfferRow {
  readonly id: string;
  readonly user_id: string;
  readonly source_player_id: string;
  readonly source_name: string;
  readonly state: "offered" | "pending" | "granted";
  readonly control_version: number;
  readonly expires_at: string;
  readonly request_id: string | null;
  readonly destination_player_id: string | null;
  readonly destination_name: string | null;
  readonly snapshot_json: string | null;
  readonly granted_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface PlaybackOffered {
  readonly state: "offered";
  readonly offerId: string;
  readonly sourcePlayerId: string;
  readonly sourceName: string;
  readonly controlVersion: number;
  readonly expiresAt: string;
}

export interface PlaybackPending {
  readonly state: "pending";
  readonly offerId: string;
  readonly sourcePlayerId: string;
  readonly destinationPlayerId: string;
  readonly destinationName: string;
  readonly requestId: string;
  readonly controlVersion: number;
  readonly expiresAt: string;
}

export interface PlaybackGranted {
  readonly state: "granted";
  readonly offerId: string;
  readonly sourcePlayerId: string;
  readonly destinationPlayerId: string;
  readonly destinationName: string;
  readonly requestId: string;
  readonly controlVersion: number;
  readonly snapshot: PlaybackSnapshot;
}

export interface PlaybackExpired {
  readonly state: "expired";
  readonly offerId: string;
  readonly controlVersion: number;
  readonly expiresAt: string;
}

export type PlaybackHandoff = PlaybackOffered | PlaybackPending | PlaybackGranted | PlaybackExpired;
export type RequestedPlaybackHandoff = PlaybackPending | PlaybackGranted | PlaybackExpired;
export type PlaybackRemoteAction = "play" | "pause" | "next" | "previous" | "seek";

export type PlaybackSseEvent =
  | {
      readonly type: "offer.updated";
      readonly offerId: string;
      readonly state: "offered" | "pending" | "granted" | "expired";
      readonly sourcePlayerId: string;
      readonly destinationPlayerId?: string;
    }
  | {
      readonly type: "remote.command";
      readonly offerId: string;
      readonly action: PlaybackRemoteAction;
      readonly positionMs?: number;
    };

interface EventSubscriber {
  readonly sessionId: string;
  readonly playerId: string;
  readonly send: (event: PlaybackSseEvent) => void;
  readonly close: () => void;
}

const subscribersByUser = new Map<string, Set<EventSubscriber>>();

export const subscribePlaybackEvents = (
  userId: string,
  sessionId: string,
  playerId: string,
  send: (event: PlaybackSseEvent) => void,
  close: () => void,
): (() => void) => {
  const entry: EventSubscriber = { sessionId, playerId, send, close };
  let bucket = subscribersByUser.get(userId);
  if (bucket === undefined) {
    bucket = new Set();
    subscribersByUser.set(userId, bucket);
  }
  bucket.add(entry);
  return () => {
    const current = subscribersByUser.get(userId);
    if (current === undefined) return;
    current.delete(entry);
    if (current.size === 0) subscribersByUser.delete(userId);
  };
};

export const disconnectPlaybackSession = (sessionId: string): void => {
  for (const [userId, bucket] of subscribersByUser) {
    for (const subscriber of bucket) {
      if (subscriber.sessionId !== sessionId) continue;
      bucket.delete(subscriber);
      subscriber.close();
    }
    if (bucket.size === 0) subscribersByUser.delete(userId);
  }
};

const publishPlaybackEvent = (
  userId: string,
  event: PlaybackSseEvent,
  targetPlayerIds?: ReadonlySet<string>,
): void => {
  const bucket = subscribersByUser.get(userId);
  if (bucket === undefined) return;
  for (const subscriber of bucket) {
    if (targetPlayerIds !== undefined && !targetPlayerIds.has(subscriber.playerId)) continue;
    subscriber.send(event);
  }
};

const isoAt = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const isRetained = (row: PlaybackOfferRow, nowMs: number): boolean => {
  if (row.state === "granted") {
    const grantedMs = Date.parse(row.granted_at ?? row.updated_at);
    return nowMs < grantedMs + RETENTION_MS;
  }
  const expiresMs = Date.parse(row.expires_at);
  if (expiresMs <= nowMs) {
    return nowMs < expiresMs + RETENTION_MS;
  }
  return true;
};

const toOffered = (row: PlaybackOfferRow): PlaybackOffered => ({
  state: "offered",
  offerId: row.id,
  sourcePlayerId: row.source_player_id,
  sourceName: row.source_name,
  controlVersion: row.control_version,
  expiresAt: row.expires_at,
});

const toPending = (row: PlaybackOfferRow): PlaybackPending => ({
  state: "pending",
  offerId: row.id,
  sourcePlayerId: row.source_player_id,
  destinationPlayerId: row.destination_player_id ?? "",
  destinationName: row.destination_name ?? "",
  requestId: row.request_id ?? "",
  controlVersion: row.control_version,
  expiresAt: row.expires_at,
});

const PlaybackSnapshotSchema = Schema.Struct({
  trackIds: Schema.Array(Schema.String),
  currentIndex: Schema.Number,
  positionMs: Schema.Number,
  wasPlaying: Schema.Boolean,
});

const parseSnapshot = (json: string | null): PlaybackSnapshot | null => {
  if (json === null) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    const decoded = Schema.decodeUnknownOption(PlaybackSnapshotSchema)(parsed);
    return Option.isSome(decoded) ? decoded.value : null;
  } catch {
    return null;
  }
};

const toGranted = (row: PlaybackOfferRow): PlaybackGranted => ({
  state: "granted",
  offerId: row.id,
  sourcePlayerId: row.source_player_id,
  destinationPlayerId: row.destination_player_id ?? "",
  destinationName: row.destination_name ?? "",
  requestId: row.request_id ?? "",
  controlVersion: row.control_version,
  snapshot: parseSnapshot(row.snapshot_json) ?? {
    trackIds: [],
    currentIndex: 0,
    positionMs: 0,
    wasPlaying: false,
  },
});

const toExpired = (row: PlaybackOfferRow): PlaybackExpired => ({
  state: "expired",
  offerId: row.id,
  controlVersion: row.control_version,
  expiresAt: row.expires_at,
});

const snapshotsEqual = (a: PlaybackSnapshot | null, b: PlaybackSnapshot): boolean => {
  if (a === null) return false;
  if (
    a.currentIndex !== b.currentIndex ||
    a.positionMs !== b.positionMs ||
    a.wasPlaying !== b.wasPlaying ||
    a.trackIds.length !== b.trackIds.length
  ) {
    return false;
  }
  for (let index = 0; index < a.trackIds.length; index += 1) {
    if (a.trackIds[index] !== b.trackIds[index]) return false;
  }
  return true;
};

const isPlayerSessionActive = (playerId: string, nowMs: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly expires_at: string }>`
      SELECT s.expires_at
      FROM playback_players p
      JOIN sessions s ON s.id = p.session_id
      WHERE p.id = ${playerId}
      LIMIT 1`;
    const row = rows[0];
    if (row === undefined) return false;
    return Date.parse(row.expires_at) > nowMs;
  });

export const registerPlaybackPlayer = (input: {
  readonly userId: string;
  readonly sessionId: string;
  readonly name: string;
}) =>
  Effect.gen(function* () {
    const trimmed = input.name.trim();
    if (trimmed.length < 1 || trimmed.length > 80) {
      return yield* Effect.fail(httpError(422, "invalid_body", "name must be 1-80 characters"));
    }
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const playerId = uuidv7();
    const proof = randomBytes(32).toString("base64url");
    const proofHash = hashToken(proof);
    yield* sql`
      INSERT INTO playback_players (id, user_id, session_id, name, proof_hash, created_at)
      VALUES (${playerId}, ${input.userId}, ${input.sessionId}, ${trimmed}, ${proofHash}, ${isoAt(nowMs)})`;
    return { playerId, proof };
  });

export const authenticatePlaybackPlayer = (input: {
  readonly userId: string;
  readonly sessionId: string;
  readonly proof: string | undefined;
}) =>
  Effect.gen(function* () {
    if (input.proof === undefined || input.proof.length < 32) {
      return yield* Effect.fail(
        httpError(403, "playback_player_forbidden", "Missing or invalid playback player proof"),
      );
    }
    const sql = yield* SqlClient.SqlClient;
    const proofHash = hashToken(input.proof);
    const rows = yield* sql<PlaybackPlayerRow>`
      SELECT id, user_id, session_id, name, proof_hash, created_at
      FROM playback_players
      WHERE proof_hash = ${proofHash}
      LIMIT 1`;
    const player = rows[0];
    if (
      player === undefined ||
      player.user_id !== input.userId ||
      player.session_id !== input.sessionId
    ) {
      return yield* Effect.fail(
        httpError(
          403,
          "playback_player_forbidden",
          "Playback player proof is not valid for this session",
        ),
      );
    }
    return player;
  });

export const listPlaybackOffers = (input: {
  readonly userId: string;
  readonly callerPlayerId: string;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const rows = yield* sql<PlaybackOfferRow & { readonly session_expires_at: string }>`
      SELECT o.id, o.user_id, o.source_player_id, o.source_name, o.state, o.control_version,
             o.expires_at, o.request_id, o.destination_player_id, o.destination_name,
             o.snapshot_json, o.granted_at, o.created_at, o.updated_at,
             s.expires_at AS session_expires_at
      FROM playback_offers o
      JOIN playback_players p ON p.id = o.source_player_id
      JOIN sessions s ON s.id = p.session_id
      WHERE o.user_id = ${input.userId}
        AND o.state = 'offered'
        AND o.source_player_id != ${input.callerPlayerId}
      ORDER BY o.id DESC`;
    const active = rows.filter(
      (row) => Date.parse(row.expires_at) > nowMs && Date.parse(row.session_expires_at) > nowMs,
    );
    const page = active.slice(input.offset, input.offset + input.limit).map(toOffered);
    return {
      items: page,
      total: active.length,
      limit: input.limit,
      offset: input.offset,
    };
  });

export const createPlaybackOffer = (input: {
  readonly userId: string;
  readonly player: PlaybackPlayerRow;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const result = yield* sql.withTransaction(
      Effect.gen(function* () {
        const existing = yield* sql<PlaybackOfferRow>`
          SELECT id, user_id, source_player_id, source_name, state, control_version,
                 expires_at, request_id, destination_player_id, destination_name,
                 snapshot_json, granted_at, created_at, updated_at
          FROM playback_offers
          WHERE source_player_id = ${input.player.id}
            AND state IN ('offered', 'pending')
          ORDER BY id DESC`;
        const active = existing.find((row) => Date.parse(row.expires_at) > nowMs);
        if (active !== undefined) {
          if (active.state === "pending") {
            return yield* Effect.fail(
              httpError(
                409,
                "handoff_in_progress",
                "A handoff request is already pending for this player",
              ),
            );
          }
          return { created: false as const, offer: toOffered(active) };
        }
        const offerId = uuidv7();
        const createdAt = isoAt(nowMs);
        const expiresAt = isoAt(nowMs + OFFER_TTL_MS);
        yield* sql`
          INSERT INTO playback_offers
            (id, user_id, source_player_id, source_name, state, control_version, expires_at,
             request_id, destination_player_id, destination_name, snapshot_json, granted_at,
             created_at, updated_at)
          VALUES
            (${offerId}, ${input.userId}, ${input.player.id}, ${input.player.name}, 'offered', 1,
             ${expiresAt}, NULL, NULL, NULL, NULL, NULL, ${createdAt}, ${createdAt})`;
        const offer: PlaybackOffered = {
          state: "offered",
          offerId,
          sourcePlayerId: input.player.id,
          sourceName: input.player.name,
          controlVersion: 1,
          expiresAt,
        };
        return { created: true as const, offer };
      }),
    );
    if (result.created) {
      publishPlaybackEvent(input.userId, {
        type: "offer.updated",
        offerId: result.offer.offerId,
        state: "offered",
        sourcePlayerId: input.player.id,
      });
    }
    return result;
  });

export const getPlaybackHandoff = (input: {
  readonly userId: string;
  readonly callerPlayerId: string;
  readonly offerId: string;
}) =>
  Effect.gen(function* () {
    if (!isUuid(input.offerId)) {
      return yield* Effect.fail(httpError(400, "invalid_offer_id", "offerId must be a valid UUID"));
    }
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const rows = yield* sql<PlaybackOfferRow>`
      SELECT id, user_id, source_player_id, source_name, state, control_version,
             expires_at, request_id, destination_player_id, destination_name,
             snapshot_json, granted_at, created_at, updated_at
      FROM playback_offers
      WHERE id = ${input.offerId}
      LIMIT 1`;
    const row = rows[0];
    if (row === undefined || row.user_id !== input.userId || !isRetained(row, nowMs)) {
      return yield* Effect.fail(httpError(404, "handoff_not_found", "Playback handoff not found"));
    }
    const isSource = row.source_player_id === input.callerPlayerId;
    const isDestination = row.destination_player_id === input.callerPlayerId;
    const isParticipant = isSource || isDestination;

    if (row.state === "granted") {
      if (!isParticipant) {
        return yield* Effect.fail(
          httpError(404, "handoff_not_found", "Playback handoff not found"),
        );
      }
      return toGranted(row);
    }
    if (Date.parse(row.expires_at) <= nowMs) {
      const allowed = row.destination_player_id !== null ? isParticipant : isSource;
      if (!allowed) {
        return yield* Effect.fail(
          httpError(404, "handoff_not_found", "Playback handoff not found"),
        );
      }
      return toExpired(row);
    }
    if (row.state === "pending") {
      if (!isParticipant) {
        return yield* Effect.fail(
          httpError(404, "handoff_not_found", "Playback handoff not found"),
        );
      }
      return toPending(row);
    }
    return toOffered(row);
  });

export const requestPlaybackHandoff = (input: {
  readonly userId: string;
  readonly caller: PlaybackPlayerRow;
  readonly offerId: string;
  readonly controlVersion: number;
}) =>
  Effect.gen(function* () {
    if (!isUuid(input.offerId)) {
      return yield* Effect.fail(httpError(400, "invalid_offer_id", "offerId must be a valid UUID"));
    }
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const outcome = yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<PlaybackOfferRow>`
          SELECT id, user_id, source_player_id, source_name, state, control_version,
                 expires_at, request_id, destination_player_id, destination_name,
                 snapshot_json, granted_at, created_at, updated_at
          FROM playback_offers
          WHERE id = ${input.offerId}
          LIMIT 1`;
        const row = rows[0];
        if (row === undefined || row.user_id !== input.userId || !isRetained(row, nowMs)) {
          return yield* Effect.fail(
            httpError(404, "handoff_not_found", "Playback handoff not found"),
          );
        }
        if (row.destination_player_id === input.caller.id) {
          if (row.state === "pending" && input.controlVersion === row.control_version) {
            if (Date.parse(row.expires_at) <= nowMs) {
              return {
                transitioned: false as const,
                handoff: toExpired(row),
                sourcePlayerId: row.source_player_id,
              };
            }
            return {
              transitioned: false as const,
              handoff: toPending(row),
              sourcePlayerId: row.source_player_id,
            };
          }
          if (row.state === "granted" && input.controlVersion === row.control_version - 1) {
            return {
              transitioned: false as const,
              handoff: toGranted(row),
              sourcePlayerId: row.source_player_id,
            };
          }
          return yield* Effect.fail(
            httpError(
              409,
              "handoff_conflict",
              "Control version does not match the original request",
            ),
          );
        }
        if (row.source_player_id === input.caller.id) {
          return yield* Effect.fail(
            httpError(409, "handoff_conflict", "A player cannot request its own handoff offer"),
          );
        }
        if (row.state !== "offered") {
          return yield* Effect.fail(
            httpError(409, "handoff_conflict", "Playback handoff is already claimed or completed"),
          );
        }
        if (Date.parse(row.expires_at) <= nowMs) {
          return yield* Effect.fail(
            httpError(409, "handoff_expired", "Playback handoff offer has expired"),
          );
        }
        if (input.controlVersion !== row.control_version) {
          return yield* Effect.fail(
            httpError(409, "handoff_conflict", "Stale control version for playback handoff"),
          );
        }
        const sourceActive = yield* isPlayerSessionActive(row.source_player_id, nowMs);
        if (!sourceActive) {
          return yield* Effect.fail(
            httpError(
              409,
              "handoff_source_unavailable",
              "Source player session is no longer active",
            ),
          );
        }
        const requestId = uuidv7();
        const deadlineMs = Math.min(Date.parse(row.expires_at), nowMs + PENDING_TTL_MS);
        const expiresAt = isoAt(deadlineMs);
        const updatedAt = isoAt(nowMs);
        yield* sql`
          UPDATE playback_offers
          SET state = 'pending',
              request_id = ${requestId},
              destination_player_id = ${input.caller.id},
              destination_name = ${input.caller.name},
              expires_at = ${expiresAt},
              updated_at = ${updatedAt}
          WHERE id = ${input.offerId}
            AND state = 'offered'
            AND control_version = ${input.controlVersion}`;
        const pending: PlaybackPending = {
          state: "pending",
          offerId: row.id,
          sourcePlayerId: row.source_player_id,
          destinationPlayerId: input.caller.id,
          destinationName: input.caller.name,
          requestId,
          controlVersion: row.control_version,
          expiresAt,
        };
        return {
          transitioned: true as const,
          handoff: pending,
          sourcePlayerId: row.source_player_id,
        };
      }),
    );
    if (outcome.transitioned) {
      publishPlaybackEvent(
        input.userId,
        {
          type: "offer.updated",
          offerId: input.offerId,
          state: "pending",
          sourcePlayerId: outcome.sourcePlayerId,
          destinationPlayerId: input.caller.id,
        },
        new Set([outcome.sourcePlayerId, input.caller.id]),
      );
    }
    return outcome.handoff;
  });

const validateSnapshotTracks = (snapshot: PlaybackSnapshot) =>
  Effect.gen(function* () {
    if (
      snapshot.trackIds.length < 1 ||
      snapshot.trackIds.length > MAX_SNAPSHOT_TRACKS ||
      !Number.isSafeInteger(snapshot.currentIndex) ||
      snapshot.currentIndex < 0 ||
      snapshot.currentIndex >= snapshot.trackIds.length ||
      !Number.isSafeInteger(snapshot.positionMs) ||
      snapshot.positionMs < 0
    ) {
      return yield* Effect.fail(
        httpError(422, "invalid_playback_snapshot", "Playback snapshot structure is invalid"),
      );
    }
    for (const trackId of snapshot.trackIds) {
      if (!isUuid(trackId)) {
        return yield* Effect.fail(
          httpError(
            422,
            "invalid_playback_snapshot",
            "Playback snapshot contains an invalid track ID",
          ),
        );
      }
    }
    const sql = yield* SqlClient.SqlClient;
    const uniqueIds = [...new Set(snapshot.trackIds)];
    const found = new Map<string, number | null>();
    for (const trackId of uniqueIds) {
      const rows = yield* sql<{ readonly id: string; readonly duration_ms: number | null }>`
        SELECT id, duration_ms
        FROM tracks
        WHERE id = ${trackId} AND missing = 0
        LIMIT 1`;
      const row = rows[0];
      if (row === undefined) {
        return yield* Effect.fail(
          httpError(
            422,
            "invalid_playback_snapshot",
            "Playback snapshot references a missing track",
          ),
        );
      }
      found.set(row.id, row.duration_ms);
    }
    const selectedTrackId = snapshot.trackIds[snapshot.currentIndex];
    const durationMs = selectedTrackId === undefined ? null : (found.get(selectedTrackId) ?? null);
    if (durationMs !== null && snapshot.positionMs > durationMs) {
      return yield* Effect.fail(
        httpError(422, "invalid_playback_snapshot", "Playback position exceeds track duration"),
      );
    }
  });

export const confirmPlaybackHandoff = (input: {
  readonly userId: string;
  readonly caller: PlaybackPlayerRow;
  readonly offerId: string;
  readonly requestId: string;
  readonly controlVersion: number;
  readonly snapshot: PlaybackSnapshot;
}) =>
  Effect.gen(function* () {
    if (!isUuid(input.offerId)) {
      return yield* Effect.fail(httpError(400, "invalid_offer_id", "offerId must be a valid UUID"));
    }
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const outcome = yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<PlaybackOfferRow>`
          SELECT id, user_id, source_player_id, source_name, state, control_version,
                 expires_at, request_id, destination_player_id, destination_name,
                 snapshot_json, granted_at, created_at, updated_at
          FROM playback_offers
          WHERE id = ${input.offerId}
          LIMIT 1`;
        const row = rows[0];
        if (row === undefined || row.user_id !== input.userId || !isRetained(row, nowMs)) {
          return yield* Effect.fail(
            httpError(404, "handoff_not_found", "Playback handoff not found"),
          );
        }
        if (row.source_player_id !== input.caller.id) {
          return yield* Effect.fail(
            httpError(
              403,
              "playback_player_forbidden",
              "Only the source player may confirm this handoff",
            ),
          );
        }
        if (row.state === "granted") {
          const existingSnapshot = parseSnapshot(row.snapshot_json);
          if (
            row.request_id === input.requestId &&
            input.controlVersion === row.control_version - 1 &&
            snapshotsEqual(existingSnapshot, input.snapshot)
          ) {
            return { transitioned: false as const, granted: toGranted(row) };
          }
          return yield* Effect.fail(
            httpError(409, "handoff_conflict", "Handoff already granted with different parameters"),
          );
        }
        if (
          row.state !== "pending" ||
          row.request_id !== input.requestId ||
          row.control_version !== input.controlVersion
        ) {
          return yield* Effect.fail(
            httpError(
              409,
              "handoff_conflict",
              "Handoff is not pending for the supplied request and version",
            ),
          );
        }
        if (Date.parse(row.expires_at) <= nowMs) {
          return yield* Effect.fail(
            httpError(409, "handoff_expired", "Pending handoff request has expired"),
          );
        }
        const destinationActive =
          row.destination_player_id !== null &&
          (yield* isPlayerSessionActive(row.destination_player_id, nowMs));
        if (!destinationActive) {
          return yield* Effect.fail(
            httpError(
              409,
              "handoff_destination_unavailable",
              "Destination player session is no longer active",
            ),
          );
        }
        yield* validateSnapshotTracks(input.snapshot);
        const nextVersion = row.control_version + 1;
        const snapshotJson = JSON.stringify(input.snapshot);
        const grantedAt = isoAt(nowMs);
        yield* sql`
          UPDATE playback_offers
          SET state = 'granted',
              control_version = ${nextVersion},
              snapshot_json = ${snapshotJson},
              granted_at = ${grantedAt},
              updated_at = ${grantedAt}
          WHERE id = ${input.offerId}
            AND state = 'pending'
            AND request_id = ${input.requestId}
            AND control_version = ${input.controlVersion}`;
        const granted: PlaybackGranted = {
          state: "granted",
          offerId: row.id,
          sourcePlayerId: row.source_player_id,
          destinationPlayerId: row.destination_player_id ?? "",
          destinationName: row.destination_name ?? "",
          requestId: input.requestId,
          controlVersion: nextVersion,
          snapshot: input.snapshot,
        };
        return { transitioned: true as const, granted };
      }),
    );
    if (outcome.transitioned) {
      publishPlaybackEvent(
        input.userId,
        {
          type: "offer.updated",
          offerId: input.offerId,
          state: "granted",
          sourcePlayerId: outcome.granted.sourcePlayerId,
          destinationPlayerId: outcome.granted.destinationPlayerId,
        },
        new Set([outcome.granted.sourcePlayerId, outcome.granted.destinationPlayerId]),
      );
    }
    return outcome.granted;
  });

export const sendPlaybackRemoteCommand = (input: {
  readonly userId: string;
  readonly caller: PlaybackPlayerRow;
  readonly offerId: string;
  readonly action: PlaybackRemoteAction;
  readonly positionMs?: number;
}) =>
  Effect.gen(function* () {
    if (!isUuid(input.offerId)) {
      return yield* Effect.fail(httpError(400, "invalid_offer_id", "offerId must be a valid UUID"));
    }
    if (
      input.action === "seek" &&
      (input.positionMs === undefined ||
        !Number.isInteger(input.positionMs) ||
        input.positionMs < 0)
    ) {
      return yield* Effect.fail(
        httpError(422, "invalid_body", "positionMs must be a non-negative integer for seek"),
      );
    }
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const rows = yield* sql<PlaybackOfferRow>`
      SELECT id, user_id, source_player_id, source_name, state, control_version,
             expires_at, request_id, destination_player_id, destination_name,
             snapshot_json, granted_at, created_at, updated_at
      FROM playback_offers
      WHERE id = ${input.offerId}
      LIMIT 1`;
    const row = rows[0];
    if (row === undefined || row.user_id !== input.userId || !isRetained(row, nowMs)) {
      return yield* Effect.fail(httpError(404, "handoff_not_found", "Playback handoff not found"));
    }
    if (row.source_player_id !== input.caller.id) {
      return yield* Effect.fail(
        httpError(
          403,
          "playback_player_forbidden",
          "Only the handed-off source player may send remote commands",
        ),
      );
    }
    if (row.state !== "granted" || row.destination_player_id === null) {
      return yield* Effect.fail(
        httpError(409, "handoff_conflict", "Remote commands require a granted handoff"),
      );
    }
    const destinationActive = yield* isPlayerSessionActive(row.destination_player_id, nowMs);
    if (!destinationActive) {
      return yield* Effect.fail(
        httpError(
          409,
          "handoff_destination_unavailable",
          "Destination player session is no longer active",
        ),
      );
    }
    publishPlaybackEvent(
      input.userId,
      {
        type: "remote.command",
        offerId: input.offerId,
        action: input.action,
        ...(input.positionMs === undefined ? {} : { positionMs: input.positionMs }),
      },
      new Set([row.destination_player_id]),
    );
    return {
      accepted: true as const,
      offerId: input.offerId,
      action: input.action,
    };
  });
