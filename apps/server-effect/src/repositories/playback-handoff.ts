import { randomBytes } from "node:crypto";
import { Clock, Effect } from "effect";
import { SqlClient } from "effect/sql";
import { hashToken } from "../auth/tokens.ts";
import { httpError } from "../http/problem.ts";
import { uuidv7 } from "../ids.ts";
import { publishPlaybackEvent } from "../playback/hub.ts";
import {
  MAX_SNAPSHOT_TRACKS,
  OFFER_TTL_MS,
  PENDING_TTL_MS,
  isRetained,
  isUuid,
  isoAt,
  parseSnapshot,
  snapshotsEqual,
  toExpired,
  toGranted,
  toOffered,
  toPending,
  type PlaybackGranted,
  type PlaybackOfferRow,
  type PlaybackOffered,
  type PlaybackPending,
  type PlaybackPlayerRow,
  type PlaybackRemoteAction,
  type PlaybackSnapshot,
} from "../playback/types.ts";

export const isPlayerSessionActive = (playerId: string, nowMs: number) =>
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
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_body", detail: "name must be 1-80 characters" }),
      );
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
        httpError({
          status: 403,
          code: "playback_player_forbidden",
          detail: "Missing or invalid playback player proof",
        }),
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
        httpError({
          status: 403,
          code: "playback_player_forbidden",
          detail: "Playback player proof is not valid for this session",
        }),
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
        AND o.destination_player_id IS NULL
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
              httpError({
                status: 409,
                code: "handoff_in_progress",
                detail: "A handoff request is already pending for this player",
              }),
            );
          }
          if (active.destination_player_id === null) {
            return { created: false as const, offer: toOffered(active) };
          }
          const reopened: PlaybackOfferRow = {
            ...active,
            destination_player_id: null,
            destination_name: null,
            expires_at: isoAt(nowMs + OFFER_TTL_MS),
          };
          yield* sql`
            UPDATE playback_offers
            SET destination_player_id = NULL,
                destination_name = NULL,
                expires_at = ${reopened.expires_at},
                updated_at = ${isoAt(nowMs)}
            WHERE id = ${active.id}`;
          return { created: true as const, offer: toOffered(reopened) };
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
      publishPlaybackEvent({
        userId: input.userId,
        event: {
          type: "offer.updated",
          offerId: result.offer.offerId,
          state: "offered",
          sourcePlayerId: input.player.id,
        },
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
      return yield* Effect.fail(
        httpError({
          status: 400,
          code: "invalid_offer_id",
          detail: "offerId must be a valid UUID",
        }),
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
      return yield* Effect.fail(
        httpError({ status: 404, code: "handoff_not_found", detail: "Playback handoff not found" }),
      );
    }
    const isSource = row.source_player_id === input.callerPlayerId;
    const isDestination = row.destination_player_id === input.callerPlayerId;
    const isParticipant = isSource || isDestination;

    if (row.state === "granted") {
      if (!isParticipant) {
        return yield* Effect.fail(
          httpError({
            status: 404,
            code: "handoff_not_found",
            detail: "Playback handoff not found",
          }),
        );
      }
      return toGranted(row);
    }
    if (Date.parse(row.expires_at) <= nowMs) {
      const allowed = row.destination_player_id !== null ? isParticipant : isSource;
      if (!allowed) {
        return yield* Effect.fail(
          httpError({
            status: 404,
            code: "handoff_not_found",
            detail: "Playback handoff not found",
          }),
        );
      }
      return toExpired(row);
    }
    if (row.state === "pending") {
      if (!isParticipant) {
        return yield* Effect.fail(
          httpError({
            status: 404,
            code: "handoff_not_found",
            detail: "Playback handoff not found",
          }),
        );
      }
      return toPending(row);
    }
    if (row.destination_player_id !== null && !isParticipant) {
      return yield* Effect.fail(
        httpError({ status: 404, code: "handoff_not_found", detail: "Playback handoff not found" }),
      );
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
      return yield* Effect.fail(
        httpError({
          status: 400,
          code: "invalid_offer_id",
          detail: "offerId must be a valid UUID",
        }),
      );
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
            httpError({
              status: 404,
              code: "handoff_not_found",
              detail: "Playback handoff not found",
            }),
          );
        }
        if (row.state !== "offered" && row.destination_player_id === input.caller.id) {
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
            httpError({
              status: 409,
              code: "handoff_conflict",
              detail: "Control version does not match the original request",
            }),
          );
        }
        if (row.source_player_id === input.caller.id) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_conflict",
              detail: "A player cannot request its own handoff offer",
            }),
          );
        }
        const isReservedForAnother =
          row.destination_player_id !== null && row.destination_player_id !== input.caller.id;
        if (row.state !== "offered" || isReservedForAnother) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_conflict",
              detail: "Playback handoff is already claimed or completed",
            }),
          );
        }
        if (Date.parse(row.expires_at) <= nowMs) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_expired",
              detail: "Playback handoff offer has expired",
            }),
          );
        }
        if (input.controlVersion !== row.control_version) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_conflict",
              detail: "Stale control version for playback handoff",
            }),
          );
        }
        const sourceActive = yield* isPlayerSessionActive(row.source_player_id, nowMs);
        if (!sourceActive) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_source_unavailable",
              detail: "Source player session is no longer active",
            }),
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
      publishPlaybackEvent({
        userId: input.userId,
        event: {
          type: "offer.updated",
          offerId: input.offerId,
          state: "pending",
          sourcePlayerId: outcome.sourcePlayerId,
          destinationPlayerId: input.caller.id,
        },
        targetPlayerIds: new Set([outcome.sourcePlayerId, input.caller.id]),
      });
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
        httpError({
          status: 422,
          code: "invalid_playback_snapshot",
          detail: "Playback snapshot structure is invalid",
        }),
      );
    }
    for (const trackId of snapshot.trackIds) {
      if (!isUuid(trackId)) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_playback_snapshot",
            detail: "Playback snapshot contains an invalid track ID",
          }),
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
          httpError({
            status: 422,
            code: "invalid_playback_snapshot",
            detail: "Playback snapshot references a missing track",
          }),
        );
      }
      found.set(row.id, row.duration_ms);
    }
    const selectedTrackId = snapshot.trackIds[snapshot.currentIndex];
    const durationMs = selectedTrackId === undefined ? null : (found.get(selectedTrackId) ?? null);
    if (durationMs !== null && snapshot.positionMs > durationMs) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_playback_snapshot",
          detail: "Playback position exceeds track duration",
        }),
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
      return yield* Effect.fail(
        httpError({
          status: 400,
          code: "invalid_offer_id",
          detail: "offerId must be a valid UUID",
        }),
      );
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
            httpError({
              status: 404,
              code: "handoff_not_found",
              detail: "Playback handoff not found",
            }),
          );
        }
        if (row.source_player_id !== input.caller.id) {
          return yield* Effect.fail(
            httpError({
              status: 403,
              code: "playback_player_forbidden",
              detail: "Only the source player may confirm this handoff",
            }),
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
            httpError({
              status: 409,
              code: "handoff_conflict",
              detail: "Handoff already granted with different parameters",
            }),
          );
        }
        if (
          row.state !== "pending" ||
          row.request_id !== input.requestId ||
          row.control_version !== input.controlVersion
        ) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_conflict",
              detail: "Handoff is not pending for the supplied request and version",
            }),
          );
        }
        if (Date.parse(row.expires_at) <= nowMs) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_expired",
              detail: "Pending handoff request has expired",
            }),
          );
        }
        const destinationActive =
          row.destination_player_id !== null &&
          (yield* isPlayerSessionActive(row.destination_player_id, nowMs));
        if (!destinationActive) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_destination_unavailable",
              detail: "Destination player session is no longer active",
            }),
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
      publishPlaybackEvent({
        userId: input.userId,
        event: {
          type: "offer.updated",
          offerId: input.offerId,
          state: "granted",
          sourcePlayerId: outcome.granted.sourcePlayerId,
          destinationPlayerId: outcome.granted.destinationPlayerId,
        },
        targetPlayerIds: new Set([
          outcome.granted.sourcePlayerId,
          outcome.granted.destinationPlayerId,
        ]),
      });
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
      return yield* Effect.fail(
        httpError({
          status: 400,
          code: "invalid_offer_id",
          detail: "offerId must be a valid UUID",
        }),
      );
    }
    if (
      input.action === "seek" &&
      (input.positionMs === undefined ||
        !Number.isInteger(input.positionMs) ||
        input.positionMs < 0)
    ) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_body",
          detail: "positionMs must be a non-negative integer for seek",
        }),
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
      return yield* Effect.fail(
        httpError({ status: 404, code: "handoff_not_found", detail: "Playback handoff not found" }),
      );
    }
    if (row.source_player_id !== input.caller.id) {
      return yield* Effect.fail(
        httpError({
          status: 403,
          code: "playback_player_forbidden",
          detail: "Only the handed-off source player may send remote commands",
        }),
      );
    }
    if (row.state !== "granted" || row.destination_player_id === null) {
      return yield* Effect.fail(
        httpError({
          status: 409,
          code: "handoff_conflict",
          detail: "Remote commands require a granted handoff",
        }),
      );
    }
    const destinationActive = yield* isPlayerSessionActive(row.destination_player_id, nowMs);
    if (!destinationActive) {
      return yield* Effect.fail(
        httpError({
          status: 409,
          code: "handoff_destination_unavailable",
          detail: "Destination player session is no longer active",
        }),
      );
    }
    publishPlaybackEvent({
      userId: input.userId,
      event: {
        type: "remote.command",
        offerId: input.offerId,
        action: input.action,
        ...(input.positionMs === undefined ? {} : { positionMs: input.positionMs }),
      },
      targetPlayerIds: new Set([row.destination_player_id]),
    });
    return {
      accepted: true as const,
      offerId: input.offerId,
      action: input.action,
    };
  });

export const deleteUserPlaybackPlayers = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM playback_players WHERE user_id = ${userId}`;
  });

export const deleteSessionPlaybackPlayers = Effect.fn("Playback.deleteSessionPlayers")(function* (
  sessionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM playback_players WHERE session_id = ${sessionId}`;
});

export const deleteOtherSessionPlaybackPlayers = (input: {
  readonly userId: string;
  readonly keepSessionId: string | null;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM playback_players
      WHERE user_id = ${input.userId} AND (session_id IS NULL OR session_id IS NOT ${input.keepSessionId})`;
  });
