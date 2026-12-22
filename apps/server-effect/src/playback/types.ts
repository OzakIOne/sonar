import { Option, Schema } from "effect";

export const OFFER_TTL_MS = 60_000;
export const PENDING_TTL_MS = 15_000;
export const RETENTION_MS = 24 * 60 * 60 * 1000;
export const MAX_SNAPSHOT_TRACKS = 200;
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

export interface PlaybackOfferRow {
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
    }
  | { readonly type: "players.updated" };

export interface PlaybackActivity {
  readonly trackTitle: string | null;
  readonly playing: boolean;
}

export interface OnlinePlaybackPlayer extends PlaybackActivity {
  readonly playerId: string;
  readonly name: string;
}

export const isoAt = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

export const isRetained = (row: PlaybackOfferRow, nowMs: number): boolean => {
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

export const toOffered = (row: PlaybackOfferRow): PlaybackOffered => ({
  state: "offered",
  offerId: row.id,
  sourcePlayerId: row.source_player_id,
  sourceName: row.source_name,
  controlVersion: row.control_version,
  expiresAt: row.expires_at,
});

export const toPending = (row: PlaybackOfferRow): PlaybackPending => ({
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

const decodeSnapshot = Schema.decodeUnknownOption(Schema.fromJsonString(PlaybackSnapshotSchema));

export const parseSnapshot = (json: string | null): PlaybackSnapshot | null => {
  if (json === null) return null;
  return Option.getOrNull(decodeSnapshot(json));
};

export const toGranted = (row: PlaybackOfferRow): PlaybackGranted => ({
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

export const toExpired = (row: PlaybackOfferRow): PlaybackExpired => ({
  state: "expired",
  offerId: row.id,
  controlVersion: row.control_version,
  expiresAt: row.expires_at,
});

export const snapshotsEqual = (a: PlaybackSnapshot | null, b: PlaybackSnapshot): boolean => {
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
