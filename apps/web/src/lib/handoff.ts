import type { Track } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import type {
  OnlinePlaybackPlayer as OnlinePlaybackPlayerSchema,
  PlaybackGranted as PlaybackGrantedSchema,
  PlaybackOffered as PlaybackOfferedSchema,
  PlaybackRemoteAction as PlaybackRemoteActionSchema,
} from "@sonar/api-client/schemas";
import { Effect } from "effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { api } from "./client.ts";
import {
  claimingOfferIdOfWorkflow,
  DEFAULT_OFFER_EXPIRY_MS,
  HandoffEffects,
  HandoffStreamError,
  noticeOfWorkflow,
  phaseOfWorkflow,
  startHandoffConnectionMachine,
  startHandoffWorkflowMachine,
  type HandoffMachinePhase,
  type HandoffWorkflowSnapshot,
} from "./handoff-machine.ts";
import { decodeOfferUpdated, decodeRemoteCommand, type OfferUpdated } from "./handoff-events.ts";
import { reportPresenceWhileConnected } from "./handoff-presence.ts";
import {
  defaultPlayerName,
  forgetRegistration,
  holdRegistration,
  readStoredRegistration,
  storeRegistration,
} from "./handoff-registration.ts";
import { fitSnapshot } from "./handoff-snapshot.ts";
import { requestTransfer } from "./handoff-transfer.ts";
import { startBrowserMachine } from "./machine-runtime.ts";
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

type OnlinePlaybackPlayer = typeof OnlinePlaybackPlayerSchema.Type;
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
  readonly players: ReadonlyArray<OnlinePlaybackPlayer>;
  readonly remoteOfferId: string | null;
  readonly remoteDestinationName: string | null;
  readonly lastNotice: string | null;
  readonly error: string | null;
  readonly dismissedOfferIds: ReadonlyArray<string>;
}

const initialState = (): HandoffState => ({
  registered: false,
  playerId: null,
  playerName: defaultPlayerName(),
  phase: "idle",
  activeOffer: null,
  offers: [],
  players: [],
  remoteOfferId: null,
  remoteDestinationName: null,
  lastNotice: null,
  error: null,
  dismissedOfferIds: [],
});

const handoffRegistry = AtomRegistry.make();
const handoffAtom = Atom.make<HandoffState>(initialState());

const read = (): HandoffState => handoffRegistry.get(handoffAtom);
const write = (update: (state: HandoffState) => HandoffState): HandoffState => {
  const nextState = update(read());
  handoffRegistry.set(handoffAtom, nextState);
  return nextState;
};

interface HandoffSessionData {
  proof: string | null;
  registerPromise: Promise<string | null> | null;
  capturedForRequest: {
    readonly key: string;
    readonly snapshot: HandoffPlaybackSnapshot;
  } | null;
  readonly appliedGrants: Set<string>;
  recovered: boolean;
  playersRequest: number;
  offersExpiry: ReturnType<typeof setTimeout> | undefined;
}

const sessionData: HandoffSessionData = {
  proof: null,
  registerPromise: null,
  capturedForRequest: null,
  appliedGrants: new Set<string>(),
  recovered: false,
  playersRequest: 0,
  offersExpiry: undefined,
};

const offerExpiryMsOf = (offer: PlaybackOffered): number => {
  const parsed = Date.parse(offer.expiresAt);
  if (!Number.isFinite(parsed)) return DEFAULT_OFFER_EXPIRY_MS;
  return Math.max(1000, parsed - Date.now());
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
  if (sessionData.appliedGrants.has(granted.offerId)) return;
  sessionData.appliedGrants.add(granted.offerId);
  const uniqueIds = [...new Set(granted.snapshot.trackIds)];
  const resolved = new Map<string, Track>();
  await Promise.all(
    uniqueIds.map(async (trackId) => {
      try {
        resolved.set(trackId, await api.library.track(trackId));
      } catch {
        return;
      }
    }),
  );
  const currentTrackId = granted.snapshot.trackIds[granted.snapshot.currentIndex];
  const tracks = granted.snapshot.trackIds
    .map((trackId) => resolved.get(trackId))
    .filter((track): track is Track => track !== undefined);
  const currentIndex = tracks.findIndex((track) => track.id === currentTrackId);
  if (tracks.length === 0 || currentIndex === -1) {
    dispatchPhase(
      () => workflowHost.send.ClaimFailed(),
      () => ({ error: "track_unavailable" }),
    );
    return;
  }
  applyHandoffSnapshot({
    tracks,
    currentIndex,
    positionMs: granted.snapshot.positionMs,
    wasPlaying: granted.snapshot.wasPlaying,
  });
  dispatchPhase(
    () => workflowHost.send.ClaimGranted(),
    () => ({
      remoteOfferId: null,
      remoteDestinationName: null,
      lastNotice: "granted",
      error: null,
    }),
  );
};

const captureStoppedPlayback = (): HandoffPlaybackSnapshot | null => {
  const stopped = stopForHandoff();
  return stopped === null ? null : fitSnapshot(stopped);
};

const resumeCapturedPlayback = (): void => {
  const captured = sessionData.capturedForRequest;
  sessionData.capturedForRequest = null;
  if (captured?.snapshot.wasPlaying === true && !player.playing()) togglePlay();
};

const checkSourceOffer = async (offerId: string): Promise<void> => {
  const currentProof = sessionData.proof;
  if (currentProof === null || phaseOfWorkflow(workflowHost.state()) === "confirming") return;
  try {
    const status = await api.library.playback.getOffer(currentProof, offerId);
    if (status.state === "offered") return;
    if (status.state === "expired") {
      resumeCapturedPlayback();
      dispatchPhase(
        () => workflowHost.send.OfferExpired(),
        () => ({
          activeOffer: null,
          lastNotice: "expired",
        }),
      );
      return;
    }
    if (status.state === "granted") {
      sessionData.capturedForRequest = null;
      dispatchPhase(
        () =>
          workflowHost.send.ConfirmSucceeded({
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
      !dispatchPhase(() =>
        workflowHost.send.ConfirmStarted({ offerId, requestId: status.requestId }),
      )
    ) {
      return;
    }
    const requestKey = `${offerId}:${status.requestId}`;
    const snapshot =
      sessionData.capturedForRequest?.key === requestKey
        ? sessionData.capturedForRequest.snapshot
        : captureStoppedPlayback();
    if (snapshot === null) {
      dispatchPhase(
        () => workflowHost.send.ConfirmFailedTerminal(),
        () => ({
          activeOffer: null,
          error: "empty_queue",
        }),
      );
      return;
    }
    sessionData.capturedForRequest = { key: requestKey, snapshot };
    const granted = await api.library.playback.confirmHandoff({
      proof: currentProof,
      offerId: offerId,
      body: {
        requestId: status.requestId,
        controlVersion: status.controlVersion,
        snapshot: {
          trackIds: [...snapshot.trackIds],
          currentIndex: snapshot.currentIndex,
          positionMs: snapshot.positionMs,
          wasPlaying: snapshot.wasPlaying,
        },
      },
    });
    sessionData.capturedForRequest = null;
    dispatchPhase(
      () =>
        workflowHost.send.ConfirmSucceeded({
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
    const terminal =
      err instanceof SonarApiError &&
      (err.status === 404 || err.status === 409 || err.status === 422);
    if (terminal && err.code === "handoff_conflict") sessionData.capturedForRequest = null;
    if (terminal) resumeCapturedPlayback();
    const message = err instanceof Error ? err.message : "handoff_failed";
    const sendFail = terminal
      ? () => workflowHost.send.ConfirmFailedTerminal()
      : () => workflowHost.send.ConfirmFailedTransient();
    if (
      !dispatchPhase(sendFail, (state) => ({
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
  const currentProof = sessionData.proof;
  if (currentProof === null) return;
  try {
    const status = await api.library.playback.getOffer(currentProof, offerId);
    if (status.state === "granted") {
      await applyGrantedOnce(status);
      return;
    }
    if (status.state === "expired") {
      dispatchPhase(
        () => workflowHost.send.OfferExpired(),
        () => ({
          lastNotice: "expired",
        }),
      );
    }
  } catch {
    // Ignore transient poll errors while waiting for source confirmation
  }
};

const handleSseFrame = (frame: SseFrame): void => {
  try {
    if (frame.event === "offer.updated") {
      const parsed = decodeOfferUpdated(frame.data);
      const state = read();
      const claimingOfferId = claimingOfferIdOfWorkflow(workflowHost.state());
      if (parsed.state === "offered" && parsed.destinationPlayerId !== undefined) {
        if (parsed.destinationPlayerId === state.playerId) void acceptTransfer(parsed.offerId);
        return;
      }
      if (
        parsed.state === "pending" &&
        state.activeOffer !== null &&
        state.activeOffer.offerId === parsed.offerId
      ) {
        void checkSourceOffer(parsed.offerId);
      } else if (parsed.state === "pending" && parsed.sourcePlayerId === state.playerId) {
        yieldPlaybackTo(parsed.offerId);
      } else if (parsed.state === "granted" && claimingOfferId === parsed.offerId) {
        void checkDestinationClaim(parsed.offerId);
      } else {
        adoptClaim(parsed);
      }
      void refreshOffers();
    } else if (frame.event === "players.updated") {
      void refreshPlayers();
      void refreshOffers();
    } else if (frame.event === "remote.command") {
      const parsed = decodeRemoteCommand(frame.data);
      executeRemoteCommand(parsed.action, parsed.positionMs);
    }
  } catch {
    // Ignore malformed SSE frames
  }
};

const adoptClaim = (event: OfferUpdated): void => {
  const awaited = event.state === "pending" || event.state === "granted";
  if (!awaited || event.destinationPlayerId !== read().playerId) return;
  if (sessionData.appliedGrants.has(event.offerId)) return;
  exitRemoteMode();
  dispatchPhase(
    () => workflowHost.send.ClaimStarted({ offerId: event.offerId }),
    () => ({ error: null, lastNotice: null }),
  );
  if (event.state === "granted") void checkDestinationClaim(event.offerId);
};

const TRANSFER_EXPIRY_MS = 15_000;

const yieldPlaybackTo = (offerId: string): void => {
  const accepted = dispatchPhase(() =>
    workflowHost.send.OfferPublished({ offerId, expiresAfterMs: TRANSFER_EXPIRY_MS }),
  );
  if (accepted) void checkSourceOffer(offerId);
};

const acceptTransfer = async (offerId: string): Promise<void> => {
  const currentProof = sessionData.proof;
  if (currentProof === null) return;
  try {
    const offer = await api.library.playback.getOffer(currentProof, offerId);
    if (offer.state !== "offered") return;
    exitRemoteMode();
    await claimOffer(offer);
  } catch {
    // The reserved offer expires by itself and the source keeps playing
  }
};

const runSseSession = (proof: string): Effect.Effect<void, HandoffStreamError> => {
  if (typeof fetch === "undefined") {
    return Effect.fail(new HandoffStreamError({ fatal: true }));
  }
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await api.library.playback.openEvents(proof, signal);
      if (!response.ok || response.body === null) {
        const fatal = response.status === 401 || response.status === 403;
        if (fatal) recoverStaleRegistration(proof);
        throw new HandoffStreamError({ fatal });
      }
      return response.body;
    },
    catch: (error) =>
      error instanceof HandoffStreamError ? error : new HandoffStreamError({ fatal: false }),
  }).pipe(
    Effect.tap(() => Effect.sync(() => void refreshPlayers())),
    Effect.flatMap((body) =>
      Effect.raceFirst(
        Effect.tryPromise({
          try: (signal) => consumeSseStream({ body, signal, onFrame: handleSseFrame }),
          catch: () => new HandoffStreamError({ fatal: false }),
        }),
        reportPresenceWhileConnected(proof).pipe(Effect.andThen(Effect.never)),
      ),
    ),
  );
};

const recoverStaleRegistration = (staleProof: string): void => {
  if (sessionData.proof !== staleProof || sessionData.recovered) return;
  sessionData.recovered = true;
  sessionData.proof = null;
  forgetRegistration();
  write((state) => ({ ...state, registered: false, playerId: null }));
  void refreshOffers();
};

const handoffEffects = {
  runEventStream: runSseSession,
  pollSourceOffer: (offerId: string) => Effect.promise(() => checkSourceOffer(offerId)),
  pollDestinationClaim: (offerId: string) => Effect.promise(() => checkDestinationClaim(offerId)),
};

const connectionHost = startBrowserMachine(
  startHandoffConnectionMachine().pipe(Effect.provideService(HandoffEffects, handoffEffects)),
);

const workflowHost = startBrowserMachine(
  startHandoffWorkflowMachine().pipe(Effect.provideService(HandoffEffects, handoffEffects)),
);

const syncFromSnapshot = (snapshot: HandoffWorkflowSnapshot): void => {
  const nextPhase = phaseOfWorkflow(snapshot);
  const notice = noticeOfWorkflow(snapshot);
  write((state) => {
    if (state.phase === nextPhase && (notice === null || state.lastNotice === notice)) {
      return state;
    }
    return {
      ...state,
      phase: nextPhase,
      activeOffer: nextPhase === "idle" ? null : state.activeOffer,
      lastNotice: notice ?? state.lastNotice,
    };
  });
};

workflowHost.subscribe(syncFromSnapshot);

const dispatchPhase = (
  send: () => void,
  patch?: (state: HandoffState) => Partial<HandoffState>,
): boolean => {
  const before = workflowHost.state();
  send();
  const after = workflowHost.state();
  if (Object.is(before, after)) return false;
  const nextPhase = phaseOfWorkflow(after);
  write((state) => ({
    ...state,
    ...(patch === undefined ? {} : patch(state)),
    phase: nextPhase,
  }));
  return true;
};

export const ensureRegistered = async (preferredName?: string): Promise<string | null> => {
  if (sessionData.proof !== null) return sessionData.proof;
  if (sessionData.registerPromise !== null) return sessionData.registerPromise;
  sessionData.registerPromise = restoreOrRegister(preferredName).finally(() => {
    sessionData.registerPromise = null;
  });
  return sessionData.registerPromise;
};

const restoreOrRegister = async (preferredName?: string): Promise<string | null> => {
  const stored = readStoredRegistration();
  if (stored !== null && !sessionData.recovered && (await holdRegistration(stored.playerId))) {
    sessionData.proof = stored.proof;
    write((state) => ({
      ...state,
      registered: true,
      playerId: stored.playerId,
      playerName: stored.name,
      error: null,
    }));
    connectionHost.send.ConnectionStarted({ proof: stored.proof });
    return stored.proof;
  }
  const chosenName = (preferredName ?? read().playerName).trim() || defaultPlayerName();
  return api.library.playback
    .registerPlayer({ name: chosenName })
    .then((registration) => {
      sessionData.proof = registration.proof;
      void holdRegistration(registration.playerId);
      storeRegistration({
        proof: registration.proof,
        playerId: registration.playerId,
        name: chosenName,
      });
      write((state) => ({
        ...state,
        registered: true,
        playerId: registration.playerId,
        playerName: chosenName,
        error: null,
      }));
      connectionHost.send.ConnectionStarted({ proof: registration.proof });
      return registration.proof;
    })
    .catch((err) => {
      write((state) => ({
        ...state,
        error: err instanceof Error ? err.message : "register_failed",
      }));
      return null;
    });
};

const scheduleOffersRefresh = (offers: ReadonlyArray<PlaybackOffered>): void => {
  clearTimeout(sessionData.offersExpiry);
  if (offers.length === 0) return;
  sessionData.offersExpiry = setTimeout(
    () => void refreshOffers(),
    Math.min(...offers.map(offerExpiryMsOf)),
  );
};

export const refreshOffers = async (): Promise<void> => {
  const currentProof = await ensureRegistered();
  if (currentProof === null) return;
  try {
    const list = await api.library.playback.listOffers(currentProof);
    if (sessionData.proof !== currentProof) return;
    scheduleOffersRefresh(list.items);
    write((state) => ({ ...state, offers: list.items, error: null }));
  } catch (err) {
    if (err instanceof SonarApiError && (err.status === 401 || err.status === 403)) {
      recoverStaleRegistration(currentProof);
      return;
    }
    write((state) => ({
      ...state,
      error: err instanceof Error ? err.message : "list_failed",
    }));
  }
};

export const refreshPlayers = async (): Promise<void> => {
  const currentProof = await ensureRegistered();
  if (currentProof === null) return;
  sessionData.playersRequest += 1;
  const request = sessionData.playersRequest;
  const players = await api.library.playback.listPlayers(currentProof).then(
    (list) => list.items,
    () => [],
  );
  if (sessionData.proof !== currentProof || sessionData.playersRequest !== request) return;
  write((state) => ({ ...state, players }));
};

const canStartTransfer = (): boolean => {
  const phase = phaseOfWorkflow(workflowHost.state());
  return phase === "idle" || phase === "remote";
};

const failTransfer = (message: string): void => {
  write((state) => ({ ...state, error: message }));
  void refreshPlayers();
};

export const takeOverFrom = async (sourcePlayerId: string): Promise<void> => {
  const currentProof = await ensureRegistered();
  const destinationPlayerId = read().playerId;
  if (currentProof === null || destinationPlayerId === null || !canStartTransfer()) return;
  try {
    const transfer = await requestTransfer({
      proof: currentProof,
      body: { sourcePlayerId, destinationPlayerId },
    });
    exitRemoteMode();
    dispatchPhase(
      () => workflowHost.send.ClaimStarted({ offerId: transfer.offerId }),
      () => ({ error: null, lastNotice: null }),
    );
    await checkDestinationClaim(transfer.offerId);
  } catch (error) {
    failTransfer(error instanceof Error ? error.message : "transfer_failed");
  }
};

export const sendToPlayer = async (destinationPlayerId: string): Promise<void> => {
  if (player.current() === null) {
    write((state) => ({ ...state, error: "empty_queue" }));
    return;
  }
  const currentProof = await ensureRegistered();
  const sourcePlayerId = read().playerId;
  if (currentProof === null || sourcePlayerId === null || !canStartTransfer()) return;
  try {
    const transfer = await requestTransfer({
      proof: currentProof,
      body: { sourcePlayerId, destinationPlayerId },
    });
    if (transfer.state !== "offered") return;
    dispatchPhase(
      () =>
        workflowHost.send.OfferPublished({
          offerId: transfer.offerId,
          expiresAfterMs: offerExpiryMsOf(transfer),
        }),
      () => ({
        activeOffer: transfer,
        remoteOfferId: null,
        remoteDestinationName: null,
        lastNotice: null,
        error: null,
      }),
    );
  } catch (error) {
    failTransfer(error instanceof Error ? error.message : "transfer_failed");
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
      () =>
        workflowHost.send.OfferPublished({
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
      !dispatchPhase(
        () => workflowHost.send.ClaimStarted({ offerId: offer.offerId }),
        () => ({
          error: null,
          lastNotice: null,
        }),
      )
    ) {
      return;
    }
    const result = await api.library.playback.requestHandoff({
      proof: currentProof,
      offerId: offer.offerId,
      body: {
        controlVersion: offer.controlVersion,
      },
    });
    if (result.state === "granted") {
      await applyGrantedOnce(result);
      return;
    }
    if (result.state === "expired") {
      dispatchPhase(
        () => workflowHost.send.OfferExpired(),
        () => ({ lastNotice: "expired" }),
      );
      void refreshOffers();
    }
  } catch (err) {
    dispatchPhase(
      () => workflowHost.send.ClaimFailed(),
      () => ({
        error: err instanceof Error ? err.message : "claim_failed",
      }),
    );
    void refreshOffers();
  }
};

export const sendRemoteCommand = async (
  action: PlaybackRemoteAction,
  positionMs?: number,
): Promise<boolean> => {
  const currentProof = sessionData.proof;
  const offerId = read().remoteOfferId;
  if (currentProof === null || offerId === null) return false;
  try {
    await api.library.playback.sendCommand({
      proof: currentProof,
      offerId: offerId,
      body: {
        action,
        ...(positionMs === undefined ? {} : { positionMs }),
      },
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
  dispatchPhase(
    () => workflowHost.send.RemoteExited(),
    () => ({
      remoteOfferId: null,
      remoteDestinationName: null,
      lastNotice: null,
    }),
  );
};

export const dismissOffer = (offerId: string): void => {
  write((state) => ({ ...state, dismissedOfferIds: [...state.dismissedOfferIds, offerId] }));
};

export const resetHandoff = (): void => {
  forgetRegistration();
  sessionData.recovered = false;
  connectionHost.send.Reset();
  workflowHost.send.Reset();
  sessionData.proof = null;
  sessionData.registerPromise = null;
  sessionData.capturedForRequest = null;
  sessionData.appliedGrants.clear();
  clearTimeout(sessionData.offersExpiry);
  handoffRegistry.set(handoffAtom, initialState());
};

export const handoff = {
  state: read,
  changes: (): Stream.Stream<HandoffState> => AtomRegistry.toStream(handoffRegistry, handoffAtom),
  ensureRegistered,
  refreshOffers,
  refreshPlayers,
  takeOverFrom,
  sendToPlayer,
  publishOffer,
  claimOffer,
  sendRemoteCommand,
  exitRemoteMode,
  dismissOffer,
  reset: resetHandoff,
};
