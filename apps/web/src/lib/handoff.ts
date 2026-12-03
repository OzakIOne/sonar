import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Track } from "@sonar/api-client";
import type {
  PlaybackGranted as PlaybackGrantedSchema,
  PlaybackOffered as PlaybackOfferedSchema,
  PlaybackRemoteAction as PlaybackRemoteActionSchema,
} from "@sonar/api-client/schemas";
import { api } from "./client.ts";

type PlaybackGranted = typeof PlaybackGrantedSchema.Type;
type PlaybackOffered = typeof PlaybackOfferedSchema.Type;
type PlaybackRemoteAction = typeof PlaybackRemoteActionSchema.Type;
import {
  applyHandoffSnapshot,
  next,
  player,
  previous,
  seekTo,
  stopForHandoff,
  togglePlay,
} from "./player.ts";

export type HandoffPhase = "idle" | "offering" | "confirming" | "claiming" | "remote";

export interface HandoffState {
  readonly registered: boolean;
  readonly playerId: string | null;
  readonly playerName: string;
  readonly phase: HandoffPhase;
  readonly activeOffer: PlaybackOffered | null;
  readonly offers: ReadonlyArray<PlaybackOffered>;
  readonly remoteOfferId: string | null;
  readonly remoteDestinationName: string | null;
  readonly lastNotice: string | null;
  readonly error: string | null;
}

const defaultPlayerName = (): string => {
  if (typeof navigator === "undefined") return "Sonar Web";
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Web";
  return `Sonar · ${browser}`;
};

const initialState = (): HandoffState => ({
  registered: false,
  playerId: null,
  playerName: defaultPlayerName(),
  phase: "idle",
  activeOffer: null,
  offers: [],
  remoteOfferId: null,
  remoteDestinationName: null,
  lastNotice: null,
  error: null,
});

const handoffRegistry = AtomRegistry.make();
const handoffAtom = Atom.make<HandoffState>(initialState());

const read = (): HandoffState => handoffRegistry.get(handoffAtom);
const write = (update: (state: HandoffState) => HandoffState): HandoffState => {
  const nextState = update(read());
  handoffRegistry.set(handoffAtom, nextState);
  return nextState;
};

let proof: string | null = null;
let eventSource: EventSource | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let registerPromise: Promise<string | null> | null = null;
let pendingClaimOfferId: string | null = null;
let confirmingOfferId: string | null = null;
const appliedGrants = new Set<string>();

const OfferUpdatedEvent = Schema.Struct({
  type: Schema.Literal("offer.updated"),
  offerId: Schema.String,
  state: Schema.Literals(["offered", "pending", "granted", "expired"]),
  sourcePlayerId: Schema.String,
  destinationPlayerId: Schema.optional(Schema.String),
});

const RemoteCommandEvent = Schema.Struct({
  type: Schema.Literal("remote.command"),
  offerId: Schema.String,
  action: Schema.Literals(["play", "pause", "next", "previous", "seek"]),
  positionMs: Schema.optional(Schema.Number),
});

const stopPolling = (): void => {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
};

const ensurePolling = (): void => {
  if (pollTimer !== null) return;
  pollTimer = setInterval(() => {
    const state = read();
    if (state.phase === "offering" && state.activeOffer !== null) {
      void checkSourceOffer(state.activeOffer.offerId);
      return;
    }
    if (state.phase === "claiming" && pendingClaimOfferId !== null) {
      void checkDestinationClaim(pendingClaimOfferId);
      return;
    }
    stopPolling();
  }, 1500);
};

const executeRemoteCommand = (action: PlaybackRemoteAction, positionMs?: number): void => {
  if (action === "play") {
    if (!player.playing()) togglePlay();
    return;
  }
  if (action === "pause") {
    if (player.playing()) togglePlay();
    return;
  }
  if (action === "next") {
    next();
    return;
  }
  if (action === "previous") {
    previous();
    return;
  }
  if (action === "seek" && positionMs !== undefined) {
    seekTo(positionMs / 1000);
  }
};

const applyGrantedOnce = async (granted: PlaybackGranted): Promise<void> => {
  const key = `${granted.offerId}:${granted.controlVersion}`;
  if (appliedGrants.has(key)) return;
  appliedGrants.add(key);
  const uniqueIds = [...new Set(granted.snapshot.trackIds)];
  const resolved = new Map<string, Track>();
  await Promise.all(
    uniqueIds.map(async (trackId) => {
      const track = await api.library.track(trackId);
      resolved.set(trackId, track);
    }),
  );
  const tracks = granted.snapshot.trackIds
    .map((trackId) => resolved.get(trackId))
    .filter((track): track is Track => track !== undefined);
  if (tracks.length === 0) return;
  applyHandoffSnapshot(
    tracks,
    granted.snapshot.currentIndex,
    granted.snapshot.positionMs,
    granted.snapshot.wasPlaying,
  );
  pendingClaimOfferId = null;
  stopPolling();
  write((state) => ({
    ...state,
    phase: "idle",
    remoteOfferId: null,
    remoteDestinationName: null,
    lastNotice: "granted",
    error: null,
  }));
};

const checkSourceOffer = async (offerId: string): Promise<void> => {
  const currentProof = proof;
  if (currentProof === null || confirmingOfferId === offerId) return;
  try {
    const status = await api.library.playback.getOffer(currentProof, offerId);
    if (status.state === "offered") return;
    if (status.state === "expired") {
      stopPolling();
      write((state) => ({
        ...state,
        phase: "idle",
        activeOffer: null,
        lastNotice: "expired",
      }));
      return;
    }
    if (status.state === "granted") {
      stopPolling();
      write((state) => ({
        ...state,
        phase: "remote",
        activeOffer: null,
        remoteOfferId: status.offerId,
        remoteDestinationName: status.destinationName,
        error: null,
      }));
      return;
    }
    // status.state === "pending": stop local audio BEFORE confirming on server
    confirmingOfferId = offerId;
    write((state) => ({ ...state, phase: "confirming" }));
    const snapshot = stopForHandoff();
    if (snapshot === null) {
      confirmingOfferId = null;
      stopPolling();
      write((state) => ({
        ...state,
        phase: "idle",
        activeOffer: null,
        error: "empty_queue",
      }));
      return;
    }
    const granted = await api.library.playback.confirmHandoff(currentProof, offerId, {
      requestId: status.requestId,
      controlVersion: status.controlVersion,
      snapshot: {
        trackIds: [...snapshot.trackIds],
        currentIndex: snapshot.currentIndex,
        positionMs: snapshot.positionMs,
        wasPlaying: snapshot.wasPlaying,
      },
    });
    confirmingOfferId = null;
    stopPolling();
    write((state) => ({
      ...state,
      phase: "remote",
      activeOffer: null,
      remoteOfferId: granted.offerId,
      remoteDestinationName: granted.destinationName,
      lastNotice: "transferred",
      error: null,
    }));
  } catch (err) {
    confirmingOfferId = null;
    write((state) => ({
      ...state,
      phase: state.activeOffer !== null ? "offering" : "idle",
      error: err instanceof Error ? err.message : "handoff_failed",
    }));
  }
};

const checkDestinationClaim = async (offerId: string): Promise<void> => {
  const currentProof = proof;
  if (currentProof === null) return;
  try {
    const status = await api.library.playback.getOffer(currentProof, offerId);
    if (status.state === "granted") {
      await applyGrantedOnce(status);
      return;
    }
    if (status.state === "expired") {
      pendingClaimOfferId = null;
      stopPolling();
      write((state) => ({
        ...state,
        phase: "idle",
        lastNotice: "expired",
      }));
    }
  } catch {
    // Ignore transient poll errors while waiting for source confirmation
  }
};

const connectEvents = (currentProof: string): void => {
  if (typeof EventSource === "undefined") return;
  if (eventSource !== null) {
    eventSource.close();
    eventSource = null;
  }
  const source = new EventSource(api.library.playback.eventsUrl(currentProof));
  source.addEventListener("offer.updated", (rawEvent) => {
    if (!(rawEvent instanceof MessageEvent) || typeof rawEvent.data !== "string") return;
    try {
      const parsed = Schema.decodeUnknownSync(OfferUpdatedEvent)(JSON.parse(rawEvent.data));
      const state = read();
      if (
        parsed.state === "pending" &&
        state.activeOffer !== null &&
        state.activeOffer.offerId === parsed.offerId
      ) {
        void checkSourceOffer(parsed.offerId);
      } else if (parsed.state === "granted" && pendingClaimOfferId === parsed.offerId) {
        void checkDestinationClaim(parsed.offerId);
      }
      void refreshOffers();
    } catch {
      // Ignore malformed SSE frames
    }
  });
  source.addEventListener("remote.command", (rawEvent) => {
    if (!(rawEvent instanceof MessageEvent) || typeof rawEvent.data !== "string") return;
    try {
      const parsed = Schema.decodeUnknownSync(RemoteCommandEvent)(JSON.parse(rawEvent.data));
      executeRemoteCommand(parsed.action, parsed.positionMs);
    } catch {
      // Ignore malformed SSE frames
    }
  });
  eventSource = source;
};

export const ensureRegistered = async (preferredName?: string): Promise<string | null> => {
  if (proof !== null) return proof;
  if (registerPromise !== null) return registerPromise;
  const chosenName = (preferredName ?? read().playerName).trim() || defaultPlayerName();
  registerPromise = api.library.playback
    .registerPlayer({ name: chosenName })
    .then((registration) => {
      proof = registration.proof;
      write((state) => ({
        ...state,
        registered: true,
        playerId: registration.playerId,
        playerName: registration.name,
        error: null,
      }));
      connectEvents(registration.proof);
      return registration.proof;
    })
    .catch((err) => {
      write((state) => ({
        ...state,
        error: err instanceof Error ? err.message : "register_failed",
      }));
      return null;
    })
    .finally(() => {
      registerPromise = null;
    });
  return registerPromise;
};

export const refreshOffers = async (): Promise<void> => {
  const currentProof = await ensureRegistered();
  if (currentProof === null) return;
  try {
    const list = await api.library.playback.listOffers(currentProof);
    write((state) => ({ ...state, offers: list.items, error: null }));
  } catch (err) {
    write((state) => ({
      ...state,
      error: err instanceof Error ? err.message : "list_failed",
    }));
  }
};

export const publishOffer = async (): Promise<PlaybackOffered | null> => {
  if (player.current() === null) {
    write((state) => ({ ...state, error: "empty_queue" }));
    return null;
  }
  const currentProof = await ensureRegistered();
  if (currentProof === null) return null;
  try {
    const offer = await api.library.playback.createOffer(currentProof);
    write((state) => ({
      ...state,
      phase: "offering",
      activeOffer: offer,
      remoteOfferId: null,
      remoteDestinationName: null,
      lastNotice: null,
      error: null,
    }));
    ensurePolling();
    return offer;
  } catch (err) {
    write((state) => ({
      ...state,
      error: err instanceof Error ? err.message : "publish_failed",
    }));
    return null;
  }
};

export const claimOffer = async (offer: PlaybackOffered): Promise<void> => {
  const currentProof = await ensureRegistered();
  if (currentProof === null) return;
  try {
    write((state) => ({ ...state, phase: "claiming", error: null, lastNotice: null }));
    const result = await api.library.playback.requestHandoff(currentProof, offer.offerId, {
      controlVersion: offer.controlVersion,
    });
    if (result.state === "granted") {
      await applyGrantedOnce(result);
      return;
    }
    if (result.state === "expired") {
      write((state) => ({ ...state, phase: "idle", lastNotice: "expired" }));
      void refreshOffers();
      return;
    }
    pendingClaimOfferId = offer.offerId;
    ensurePolling();
  } catch (err) {
    write((state) => ({
      ...state,
      phase: "idle",
      error: err instanceof Error ? err.message : "claim_failed",
    }));
    void refreshOffers();
  }
};

export const sendRemoteCommand = async (
  action: PlaybackRemoteAction,
  positionMs?: number,
): Promise<boolean> => {
  const currentProof = proof;
  const offerId = read().remoteOfferId;
  if (currentProof === null || offerId === null) return false;
  try {
    await api.library.playback.sendCommand(currentProof, offerId, {
      action,
      ...(positionMs === undefined ? {} : { positionMs }),
    });
    return true;
  } catch (err) {
    write((state) => ({
      ...state,
      error: err instanceof Error ? err.message : "remote_failed",
    }));
    return false;
  }
};

export const exitRemoteMode = (): void => {
  write((state) => ({
    ...state,
    phase: "idle",
    remoteOfferId: null,
    remoteDestinationName: null,
    lastNotice: null,
  }));
};

export const resetHandoff = (): void => {
  stopPolling();
  if (eventSource !== null) {
    eventSource.close();
    eventSource = null;
  }
  proof = null;
  pendingClaimOfferId = null;
  confirmingOfferId = null;
  appliedGrants.clear();
  handoffRegistry.set(handoffAtom, initialState());
};

export const handoff = {
  state: read,
  changes: (): Stream.Stream<HandoffState> => AtomRegistry.toStream(handoffRegistry, handoffAtom),
  ensureRegistered,
  refreshOffers,
  publishOffer,
  claimOffer,
  sendRemoteCommand,
  exitRemoteMode,
  reset: resetHandoff,
};
