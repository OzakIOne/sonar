import { Clock, Effect } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import { uuidv7 } from "../ids.ts";
import {
  isPlaybackPlayerOnline,
  isPlaybackPlayerPlaying,
  listOnlinePlaybackPlayers,
  publishPlaybackEvent,
  setPlaybackActivity,
} from "../playback/hub.ts";
import {
  PENDING_TTL_MS,
  isUuid,
  isoAt,
  toGranted,
  toOffered,
  toPending,
  type PlaybackOfferRow,
  type PlaybackPlayerRow,
} from "../playback/types.ts";
import { isPlayerSessionActive } from "./playback-handoff.ts";

export const reportPlaybackPresence = (input: {
  readonly userId: string;
  readonly playerId: string;
  readonly trackId: string | null;
  readonly playing: boolean;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly title: string }>`
      SELECT title FROM tracks WHERE id = ${input.trackId} AND missing = 0 LIMIT 1`;
    const track = rows[0];
    setPlaybackActivity({
      userId: input.userId,
      playerId: input.playerId,
      activity:
        track === undefined
          ? { trackTitle: null, playing: false }
          : { trackTitle: track.title, playing: input.playing },
    });
  }).pipe(Effect.withSpan("playback.reportPresence"));

export const listConnectedPlaybackPlayers = (input: {
  readonly userId: string;
  readonly exceptPlayerId: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const rows = yield* sql<{ readonly id: string; readonly expires_at: string }>`
      SELECT p.id, s.expires_at
      FROM playback_players p
      JOIN sessions s ON s.id = p.session_id
      WHERE p.user_id = ${input.userId}`;
    const authorized = new Set(
      rows.filter((row) => Date.parse(row.expires_at) > nowMs).map((row) => row.id),
    );
    return listOnlinePlaybackPlayers(input).filter((player) => authorized.has(player.playerId));
  }).pipe(Effect.withSpan("playback.listConnectedPlayers"));

const findJustGranted = (input: {
  readonly sourcePlayerId: string;
  readonly destinationPlayerId: string;
  readonly nowMs: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<PlaybackOfferRow>`
      SELECT id, user_id, source_player_id, source_name, state, control_version,
             expires_at, request_id, destination_player_id, destination_name,
             snapshot_json, granted_at, created_at, updated_at
      FROM playback_offers
      WHERE state = 'granted'
        AND (source_player_id = ${input.sourcePlayerId}
          OR destination_player_id = ${input.sourcePlayerId})
      ORDER BY granted_at DESC
      LIMIT 1`;
    const latest = rows[0];
    if (
      latest === undefined ||
      latest.source_player_id !== input.sourcePlayerId ||
      latest.destination_player_id !== input.destinationPlayerId ||
      Date.parse(latest.granted_at ?? latest.updated_at) + PENDING_TTL_MS <= input.nowMs ||
      isPlaybackPlayerPlaying(input.sourcePlayerId)
    ) {
      return undefined;
    }
    return latest;
  });

const requirePeer = (input: {
  readonly userId: string;
  readonly peerId: string;
  readonly unavailableCode: "handoff_source_unavailable" | "handoff_destination_unavailable";
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const rows = yield* sql<{ readonly id: string; readonly name: string }>`
      SELECT id, name FROM playback_players
      WHERE id = ${input.peerId} AND user_id = ${input.userId}
      LIMIT 1`;
    const peer = rows[0];
    if (peer === undefined) {
      return yield* Effect.fail(
        httpError({
          status: 404,
          code: "playback_player_not_found",
          detail: "Playback player not found",
        }),
      );
    }
    const online = isPlaybackPlayerOnline({ userId: input.userId, playerId: peer.id });
    if (!online || !(yield* isPlayerSessionActive(peer.id, nowMs))) {
      return yield* Effect.fail(
        httpError({
          status: 409,
          code: input.unavailableCode,
          detail: "The other player is no longer connected",
        }),
      );
    }
    return peer;
  });

export const startPlaybackTransfer = (input: {
  readonly userId: string;
  readonly caller: PlaybackPlayerRow;
  readonly sourcePlayerId: string;
  readonly destinationPlayerId: string;
}) =>
  Effect.gen(function* () {
    if (
      !isUuid(input.sourcePlayerId) ||
      !isUuid(input.destinationPlayerId) ||
      input.sourcePlayerId === input.destinationPlayerId
    ) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_body",
          detail: "sourcePlayerId and destinationPlayerId must be two distinct UUIDs",
        }),
      );
    }
    const callerIsSource = input.sourcePlayerId === input.caller.id;
    if (!callerIsSource && input.destinationPlayerId !== input.caller.id) {
      return yield* Effect.fail(
        httpError({
          status: 403,
          code: "playback_player_forbidden",
          detail: "A player may only start a transfer it takes part in",
        }),
      );
    }
    const peer = yield* requirePeer({
      userId: input.userId,
      peerId: callerIsSource ? input.destinationPlayerId : input.sourcePlayerId,
      unavailableCode: callerIsSource
        ? "handoff_destination_unavailable"
        : "handoff_source_unavailable",
    });
    const source = callerIsSource ? input.caller : peer;
    const destination = callerIsSource ? peer : input.caller;

    const sql = yield* SqlClient.SqlClient;
    const nowMs = yield* Clock.currentTimeMillis;
    const outcome = yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<PlaybackOfferRow>`
          SELECT id, user_id, source_player_id, source_name, state, control_version,
                 expires_at, request_id, destination_player_id, destination_name,
                 snapshot_json, granted_at, created_at, updated_at
          FROM playback_offers
          WHERE user_id = ${input.userId}
            AND state IN ('offered', 'pending')
          ORDER BY id DESC`;
        const active = rows.filter((row) => Date.parse(row.expires_at) > nowMs);
        const participants = new Set([source.id, destination.id]);
        const pending = active.find(
          (row) =>
            row.state === "pending" &&
            (participants.has(row.source_player_id) ||
              participants.has(row.destination_player_id ?? "")),
        );
        if (pending !== undefined) {
          const isReplay =
            !callerIsSource &&
            pending.source_player_id === source.id &&
            pending.destination_player_id === destination.id;
          if (isReplay) return { started: false, row: pending };
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "handoff_in_progress",
              detail: "One of the players already takes part in a pending handoff",
            }),
          );
        }
        if (!callerIsSource) {
          const justGranted = yield* findJustGranted({
            sourcePlayerId: source.id,
            destinationPlayerId: destination.id,
            nowMs,
          });
          if (justGranted !== undefined) return { started: false, row: justGranted };
        }
        const offered = active.find((row) => row.source_player_id === source.id);
        const updatedAt = isoAt(nowMs);
        const row: PlaybackOfferRow = {
          id: offered?.id ?? uuidv7(),
          user_id: input.userId,
          source_player_id: source.id,
          source_name: source.name,
          state: callerIsSource ? "offered" : "pending",
          control_version: offered?.control_version ?? 1,
          expires_at: isoAt(nowMs + PENDING_TTL_MS),
          request_id: callerIsSource ? null : uuidv7(),
          destination_player_id: destination.id,
          destination_name: destination.name,
          snapshot_json: null,
          granted_at: null,
          created_at: offered?.created_at ?? updatedAt,
          updated_at: updatedAt,
        };
        yield* sql`
          INSERT INTO playback_offers
            (id, user_id, source_player_id, source_name, state, control_version, expires_at,
             request_id, destination_player_id, destination_name, snapshot_json, granted_at,
             created_at, updated_at)
          VALUES
            (${row.id}, ${row.user_id}, ${row.source_player_id}, ${row.source_name}, ${row.state},
             ${row.control_version}, ${row.expires_at}, ${row.request_id},
             ${row.destination_player_id}, ${row.destination_name}, NULL, NULL,
             ${row.created_at}, ${row.updated_at})
          ON CONFLICT (id) DO UPDATE SET
            state = excluded.state,
            expires_at = excluded.expires_at,
            request_id = excluded.request_id,
            destination_player_id = excluded.destination_player_id,
            destination_name = excluded.destination_name,
            updated_at = excluded.updated_at`;
        return { started: true, row };
      }),
    );
    if (outcome.started) {
      publishPlaybackEvent({
        userId: input.userId,
        event: {
          type: "offer.updated",
          offerId: outcome.row.id,
          state: callerIsSource ? "offered" : "pending",
          sourcePlayerId: source.id,
          destinationPlayerId: destination.id,
        },
        targetPlayerIds: new Set([source.id, destination.id]),
      });
    }
    if (outcome.row.state === "granted") return toGranted(outcome.row);
    return outcome.row.state === "pending" ? toPending(outcome.row) : toOffered(outcome.row);
  }).pipe(Effect.withSpan("playback.startTransfer"));
