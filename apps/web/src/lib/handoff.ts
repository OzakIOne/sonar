import type { Track } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import type {
  PlaybackGranted as PlaybackGrantedSchema,
  PlaybackOffered as PlaybackOfferedSchema,
  PlaybackRemoteAction as PlaybackRemoteActionSchema,
} from "@sonar/api-client/schemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { api } from "./client.ts";
import {
  DEFAULT_OFFER_EXPIRY_MS,
  HandoffEvents,
  initialHandoffSnapshot,
  phaseOfSnapshot,
  transitionHandoff,
  type HandoffEvent,
  type HandoffMachinePhase,
  type HandoffSnapshot,
} from "./handoff-machine.ts";
import {
  applyHandoffSnapshot,
  next,
  player,
  previous,
  seekTo,
  stopForHandoff,
  togglePlay,
  type HandoffPlaybackSnapshot,
} from "./player.ts";
import { consumeSseStream, type SseFrame } from "./sse.ts";

type PlaybackGranted = typeof PlaybackGrantedSchema.Type;
type PlaybackOffered = typeof PlaybackOfferedSchema.Type;
type PlaybackRemoteAction = typeof PlaybackRemoteActionSchema.Type;

export type HandoffPhase = HandoffMachinePhase;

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

interface HandoffRuntime {
  machine: HandoffSnapshot;
  proof: string | null;
  sseAbort: AbortController | null;
  sseReconnectTimer: ReturnType<typeof setTimeout> | null;
  pollTimer: ReturnType<typeof setInterval> | null;
  registerPromise: Promise<string | null> | null;
  pendingClaimOfferId: string | null;
  confirmingOfferId: string | null;
  capturedForRequest: {
    readonly key: string;
    readonly snapshot: HandoffPlaybackSnapshot;
  } | null;
  readonly appliedGrants: Set<string>;
}

const runtime: HandoffRuntime = {
  machine: initialHandoffSnapshot(),
  proof: null,
  sseAbort: null,
  sseReconnectTimer: null,
  pollTimer: null,
  registerPromise: null,
  pendingClaimOfferId: null,
  confirmingOfferId: null,
  capturedForRequest: null,
  appliedGrants: new Set<string>(),
};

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

const dispatchPhase = (
  event: HandoffEvent,
  patch?: (state: HandoffState) => Partial<HandoffState>,
): boolean => {
  const step = transitionHandoff(runtime.machine, event);
  if (!step.changed) return false;
  runtime.machine = step.next;
  const nextPhase = phaseOfSnapshot(step.next);
  write((state) => ({
    ...state,
    ...(patch === undefined ? {} : patch(state)),
    phase: nextPhase,
  }));
  return true;
};

const offerExpiryMsOf = (offer: PlaybackOffered): number => {
  const parsed = Date.parse(offer.expiresAt);
  if (!Number.isFinite(parsed)) return DEFAULT_OFFER_EXPIRY_MS;
  return Math.max(1000, parsed - Date.now());
};

const stopPolling = (): void => {
  if (runtime.pollTimer !== null) {
    clearInterval(runtime.pollTimer);
    runtime.pollTimer = null;
  }
};

const ensurePolling = (): void => {
  if (runtime.pollTimer !== null) return;
  runtime.pollTimer = setInterval(() => {
    const state = read();
    if (state.phase === "offering" && state.activeOffer !== null) {
      void checkSourceOffer(state.activeOffer.offerId);
      return;
    }
    if (state.phase === "claiming" && runtime.pendingClaimOfferId !== null) {
      void checkDestinationClaim(runtime.pendingClaimOfferId);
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
  if (runtime.appliedGrants.has(key)) return;
  runtime.appliedGrants.add(key);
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
  runtime.pendingClaimOfferId = null;
  stopPolling();
  dispatchPhase(HandoffEvents.ClaimGranted(), () => ({
    remoteOfferId: null,
    remoteDestinationName: null,
    lastNotice: "granted",
    error: null,
  }));
};

const checkSourceOffer = async (offerId: string): Promise<void> => {
  const currentProof = runtime.proof;
  if (currentProof === null || runtime.confirmingOfferId === offerId) return;
  try {
    const status = await api.library.playback.getOffer(currentProof, offerId);
    if (status.state === "offered") return;
    if (status.state === "expired") {
      runtime.capturedForRequest = null;
      stopPolling();
      dispatchPhase(HandoffEvents.OfferExpired(), () => ({
        activeOffer: null,
        lastNotice: "expired",
      }));
      return;
    }
    if (status.state === "granted") {
      runtime.capturedForRequest = null;
      stopPolling();
      dispatchPhase(
        HandoffEvents.ConfirmSucceeded({
          offerId: status.offerId,
          destinationName: status.destinationName,
        }),
        () => ({
          activeOffer: null,
          remoteOfferId: status.offerId,
          remoteDestinationName: status.destinationName,
          error: null,
        }),
      );
      return;
    }
    if (
      !dispatchPhase(
        HandoffEvents.ConfirmStarted({ offerId, requestId: status.requestId }),
      )
    ) {
      return;
    }
    runtime.confirmingOfferId = offerId;
    const requestKey = `${offerId}:${status.requestId}`;
    const snapshot =
      runtime.capturedForRequest?.key === requestKey
        ? runtime.capturedForRequest.snapshot
        : stopForHandoff();
    if (snapshot === null) {
      runtime.confirmingOfferId = null;
      stopPolling();
      dispatchPhase(HandoffEvents.ConfirmFailedTerminal(), () => ({
        activeOffer: null,
        error: "empty_queue",
      }));
      return;
    }
    runtime.capturedForRequest = { key: requestKey, snapshot };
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
    runtime.confirmingOfferId = null;
    runtime.capturedForRequest = null;
    stopPolling();
    dispatchPhase(
      HandoffEvents.ConfirmSucceeded({
        offerId: granted.offerId,
        destinationName: granted.destinationName,
      }),
      () => ({
        activeOffer: null,
        remoteOfferId: granted.offerId,
        remoteDestinationName: granted.destinationName,
        lastNotice: "transferred",
        error: null,
      }),
    );
  } catch (err) {
    runtime.confirmingOfferId = null;
    const terminal =
      err instanceof SonarApiError &&
      (err.status === 404 || err.status === 409 || err.status === 422);
    if (terminal) {
      runtime.capturedForRequest = null;
      stopPolling();
    }
    const message = err instanceof Error ? err.message : "handoff_failed";
    const failEvent = terminal
      ? HandoffEvents.ConfirmFailedTerminal()
      : HandoffEvents.ConfirmFailedTransient();
    if (
      !dispatchPhase(failEvent, (state) => ({
        activeOffer: terminal ? null : state.activeOffer,
        error: message,
      }))
    ) {
      write((state) => ({
        ...state,
        activeOffer: terminal ? null : state.activeOffer,
        error: message,
      }));
    }
  }
};

const checkDestinationClaim = async (offerId: string): Promise<void> => {
  const currentProof = runtime.proof;
  if (currentProof === null) return;
  try {
    const status = await api.library.playback.getOffer(currentProof, offerId);
    if (status.state === "granted") {
      await applyGrantedOnce(status);
      return;
    }
    if (status.state === "expired") {
      runtime.pendingClaimOfferId = null;
      stopPolling();
      dispatchPhase(HandoffEvents.OfferExpired(), () => ({
        lastNotice: "expired",
      }));
    }
  } catch {
    // Ignore transient poll errors while waiting for source confirmation
  }
};

const handleSseFrame = (frame: SseFrame): void => {
  try {
    const json: unknown = JSON.parse(frame.data);
    if (frame.event === "offer.updated") {
      const parsed = Schema.decodeUnknownSync(OfferUpdatedEvent)(json);
      const state = read();
      if (
        parsed.state === "pending" &&
        state.activeOffer !== null &&
        state.activeOffer.offerId === parsed.offerId
      ) {
        void checkSourceOffer(parsed.offerId);
      } else if (parsed.state === "granted" && runtime.pendingClaimOfferId === parsed.offerId) {
        void checkDestinationClaim(parsed.offerId);
      }
      void refreshOffers();
    } else if (frame.event === "remote.command") {
      const parsed = Schema.decodeUnknownSync(RemoteCommandEvent)(json);
      executeRemoteCommand(parsed.action, parsed.positionMs);
    }
  } catch {
    // Ignore malformed SSE frames
  }
};

const stopEvents = (): void => {
  if (runtime.sseReconnectTimer !== null) {
    clearTimeout(runtime.sseReconnectTimer);
    runtime.sseReconnectTimer = null;
  }
  if (runtime.sseAbort !== null) {
    runtime.sseAbort.abort();
    runtime.sseAbort = null;
  }
};

const connectEvents = (currentProof: string): void => {
  if (typeof fetch === "undefined") return;
  stopEvents();
  const controller = new AbortController();
  runtime.sseAbort = controller;

  const scheduleReconnect = (): void => {
    if (controller.signal.aborted || runtime.proof !== currentProof) return;
    runtime.sseReconnectTimer = setTimeout(() => {
      runtime.sseReconnectTimer = null;
      if (!controller.signal.aborted && runtime.proof === currentProof) {
        connectEvents(currentProof);
      }
    }, 3000);
  };

  void (async () => {
    try {
      const response = await api.library.playback.openEvents(currentProof, controller.signal);
      if (!response.ok || response.body === null) {
        if (response.status !== 401 && response.status !== 403) scheduleReconnect();
        return;
      }
      await consumeSseStream(response.body, controller.signal, handleSseFrame);
      scheduleReconnect();
    } catch {
      scheduleReconnect();
    }
  })();
};

export const ensureRegistered = async (preferredName?: string): Promise<string | null> => {
  if (runtime.proof !== null) return runtime.proof;
  if (runtime.registerPromise !== null) return runtime.registerPromise;
  const chosenName = (preferredName ?? read().playerName).trim() || defaultPlayerName();
  runtime.registerPromise = api.library.playback
    .registerPlayer({ name: chosenName })
    .then((registration) => {
      runtime.proof = registration.proof;
      write((state) => ({
        ...state,
        registered: true,
        playerId: registration.playerId,
        playerName: chosenName,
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
      runtime.registerPromise = null;
    });
  return runtime.registerPromise;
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
    dispatchPhase(
      HandoffEvents.OfferPublished({
        offerId: offer.offerId,
        expiresAfterMs: offerExpiryMsOf(offer),
      }),
      () => ({
        activeOffer: offer,
        remoteOfferId: null,
        remoteDestinationName: null,
        lastNotice: null,
        error: null,
      }),
    );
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
    if (
      !dispatchPhase(HandoffEvents.ClaimStarted({ offerId: offer.offerId }), () => ({
        error: null,
        lastNotice: null,
      }))
    ) {
      return;
    }
    const result = await api.library.playback.requestHandoff(currentProof, offer.offerId, {
      controlVersion: offer.controlVersion,
    });
    if (result.state === "granted") {
      await applyGrantedOnce(result);
      return;
    }
    if (result.state === "expired") {
      dispatchPhase(HandoffEvents.OfferExpired(), () => ({ lastNotice: "expired" }));
      void refreshOffers();
      return;
    }
    runtime.pendingClaimOfferId = offer.offerId;
    ensurePolling();
  } catch (err) {
    dispatchPhase(HandoffEvents.ClaimFailed(), () => ({
      error: err instanceof Error ? err.message : "claim_failed",
    }));
    void refreshOffers();
  }
};

export const sendRemoteCommand = async (
  action: PlaybackRemoteAction,
  positionMs?: number,
): Promise<boolean> => {
  const currentProof = runtime.proof;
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
  dispatchPhase(HandoffEvents.RemoteExited(), () => ({
    remoteOfferId: null,
    remoteDestinationName: null,
    lastNotice: null,
  }));
};

export const resetHandoff = (): void => {
  stopPolling();
  stopEvents();
  runtime.machine = initialHandoffSnapshot();
  runtime.proof = null;
  runtime.registerPromise = null;
  runtime.pendingClaimOfferId = null;
  runtime.confirmingOfferId = null;
  runtime.capturedForRequest = null;
  runtime.appliedGrants.clear();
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
