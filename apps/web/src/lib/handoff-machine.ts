import { Context, Data, Duration, Effect, Schema } from "effect";
import { Actor, Event, Machine, State } from "sigil/machine";

export const DEFAULT_OFFER_EXPIRY_MS = 60_000;
export const HANDOFF_POLL_INTERVAL_MS = 1_500;
export const HANDOFF_SSE_RECONNECT_MS = 3_000;

export class HandoffStreamError extends Data.TaggedError("HandoffStreamError")<{
  readonly fatal: boolean;
}> {}

export interface HandoffEffectsShape {
  readonly runEventStream: (proof: string) => Effect.Effect<void, HandoffStreamError>;
  readonly pollSourceOffer: (offerId: string) => Effect.Effect<void>;
  readonly pollDestinationClaim: (offerId: string) => Effect.Effect<void>;
}

export class HandoffEffects extends Context.Service<HandoffEffects, HandoffEffectsShape>()(
  "sonar/HandoffEffects",
) {}

export const HandoffConnectionState = State({
  disconnected: {},
  connected: { proof: Schema.String },
  reconnecting: { proof: Schema.String },
});

export const HandoffConnectionEvents = Event({
  ConnectionStarted: { proof: Schema.String },
  Reset: {},
  $StreamEnded: {},
  $StreamFailedFatal: {},
  $StreamFailedTransient: {},
  $ReconnectReady: {},
});

export const HandoffConnectionMachine = Machine.make({
  name: "HandoffConnection",
  state: HandoffConnectionState,
  event: HandoffConnectionEvents,
  initial: HandoffConnectionState.disconnected,
})
  .on(HandoffConnectionState.disconnected, HandoffConnectionEvents.ConnectionStarted, ({ event }) =>
    HandoffConnectionState.connected({ proof: event.proof }),
  )
  .reenter(
    HandoffConnectionState.connected,
    HandoffConnectionEvents.ConnectionStarted,
    ({ event }) => HandoffConnectionState.connected({ proof: event.proof }),
  )
  .on(
    HandoffConnectionState.connected,
    HandoffConnectionEvents.Reset,
    () => HandoffConnectionState.disconnected,
  )
  .task(
    HandoffConnectionState.connected,
    ({ state }) =>
      Effect.flatMap(HandoffEffects, (svc) => svc.runEventStream(state.proof)).pipe(
        Effect.as(HandoffConnectionEvents.$StreamEnded),
      ),
    {
      onFailure: (error) =>
        error.fatal
          ? HandoffConnectionEvents.$StreamFailedFatal
          : HandoffConnectionEvents.$StreamFailedTransient,
    },
  )
  .on(HandoffConnectionState.connected, HandoffConnectionEvents.$StreamEnded, ({ state }) =>
    HandoffConnectionState.reconnecting({ proof: state.proof }),
  )
  .on(
    HandoffConnectionState.connected,
    HandoffConnectionEvents.$StreamFailedTransient,
    ({ state }) => HandoffConnectionState.reconnecting({ proof: state.proof }),
  )
  .on(
    HandoffConnectionState.connected,
    HandoffConnectionEvents.$StreamFailedFatal,
    () => HandoffConnectionState.disconnected,
  )
  .timeout(HandoffConnectionState.reconnecting, {
    duration: HANDOFF_SSE_RECONNECT_MS,
    event: HandoffConnectionEvents.$ReconnectReady,
  })
  .on(HandoffConnectionState.reconnecting, HandoffConnectionEvents.$ReconnectReady, ({ state }) =>
    HandoffConnectionState.connected({ proof: state.proof }),
  )
  .on(HandoffConnectionState.reconnecting, HandoffConnectionEvents.ConnectionStarted, ({ event }) =>
    HandoffConnectionState.connected({ proof: event.proof }),
  )
  .on(
    HandoffConnectionState.reconnecting,
    HandoffConnectionEvents.Reset,
    () => HandoffConnectionState.disconnected,
  );

export const HandoffWorkflowState = State({
  idle: { notice: Schema.NullOr(Schema.String) },
  offering: { offerId: Schema.String, expiresAfterMs: Schema.Number },
  confirming: {
    offerId: Schema.String,
    requestId: Schema.String,
    expiresAfterMs: Schema.Number,
  },
  claiming: { offerId: Schema.String },
  remote: { offerId: Schema.String, destinationName: Schema.String },
});

export const HandoffWorkflowEvents = Event({
  OfferPublished: { offerId: Schema.String, expiresAfterMs: Schema.Number },
  ClaimStarted: { offerId: Schema.String },
  ConfirmStarted: { offerId: Schema.String, requestId: Schema.String },
  ConfirmSucceeded: { offerId: Schema.String, destinationName: Schema.String },
  ConfirmFailedTransient: {},
  ConfirmFailedTerminal: {},
  ClaimGranted: {},
  ClaimFailed: {},
  OfferExpired: {},
  RemoteExited: {},
  Reset: {},
  $OfferTimedOut: {},
});

export const HandoffWorkflowMachine = Machine.make({
  name: "HandoffWorkflow",
  state: HandoffWorkflowState,
  event: HandoffWorkflowEvents,
  initial: HandoffWorkflowState.idle({ notice: null }),
})
  .on(HandoffWorkflowState.idle, HandoffWorkflowEvents.OfferPublished, ({ event }) =>
    HandoffWorkflowState.offering({
      offerId: event.offerId,
      expiresAfterMs: event.expiresAfterMs,
    }),
  )
  .on(HandoffWorkflowState.idle, HandoffWorkflowEvents.ClaimStarted, ({ event }) =>
    HandoffWorkflowState.claiming({ offerId: event.offerId }),
  )
  .on(HandoffWorkflowState.idle, HandoffWorkflowEvents.Reset, () =>
    HandoffWorkflowState.idle({ notice: null }),
  )
  .timeout(HandoffWorkflowState.offering, {
    duration: (state) => Math.max(1, state.expiresAfterMs),
    event: HandoffWorkflowEvents.$OfferTimedOut,
  })
  .spawn(HandoffWorkflowState.offering, ({ state }) =>
    Effect.flatMap(HandoffEffects, (svc) =>
      Effect.sleep(Duration.millis(HANDOFF_POLL_INTERVAL_MS)).pipe(
        Effect.andThen(svc.pollSourceOffer(state.offerId)),
        Effect.forever,
      ),
    ),
  )
  .reenter(HandoffWorkflowState.offering, HandoffWorkflowEvents.OfferPublished, ({ event }) =>
    HandoffWorkflowState.offering({
      offerId: event.offerId,
      expiresAfterMs: event.expiresAfterMs,
    }),
  )
  .on(HandoffWorkflowState.offering, HandoffWorkflowEvents.ConfirmStarted, ({ state, event }) =>
    HandoffWorkflowState.confirming({
      offerId: event.offerId,
      requestId: event.requestId,
      expiresAfterMs: state.expiresAfterMs,
    }),
  )
  .on(HandoffWorkflowState.offering, HandoffWorkflowEvents.ConfirmSucceeded, ({ event }) =>
    HandoffWorkflowState.remote({
      offerId: event.offerId,
      destinationName: event.destinationName,
    }),
  )
  .on(HandoffWorkflowState.offering, HandoffWorkflowEvents.ClaimStarted, ({ event }) =>
    HandoffWorkflowState.claiming({ offerId: event.offerId }),
  )
  .on(HandoffWorkflowState.offering, HandoffWorkflowEvents.OfferExpired, () =>
    HandoffWorkflowState.idle({ notice: "expired" }),
  )
  .on(HandoffWorkflowState.offering, HandoffWorkflowEvents.$OfferTimedOut, () =>
    HandoffWorkflowState.idle({ notice: "expired" }),
  )
  .on(HandoffWorkflowState.offering, HandoffWorkflowEvents.Reset, () =>
    HandoffWorkflowState.idle({ notice: null }),
  )
  .on(HandoffWorkflowState.confirming, HandoffWorkflowEvents.ConfirmSucceeded, ({ event }) =>
    HandoffWorkflowState.remote({
      offerId: event.offerId,
      destinationName: event.destinationName,
    }),
  )
  .on(HandoffWorkflowState.confirming, HandoffWorkflowEvents.ConfirmFailedTransient, ({ state }) =>
    HandoffWorkflowState.offering({
      offerId: state.offerId,
      expiresAfterMs: state.expiresAfterMs,
    }),
  )
  .on(HandoffWorkflowState.confirming, HandoffWorkflowEvents.ConfirmFailedTerminal, () =>
    HandoffWorkflowState.idle({ notice: null }),
  )
  .on(HandoffWorkflowState.confirming, HandoffWorkflowEvents.OfferExpired, () =>
    HandoffWorkflowState.idle({ notice: "expired" }),
  )
  .on(HandoffWorkflowState.confirming, HandoffWorkflowEvents.Reset, () =>
    HandoffWorkflowState.idle({ notice: null }),
  )
  .spawn(HandoffWorkflowState.claiming, ({ state }) =>
    Effect.flatMap(HandoffEffects, (svc) =>
      Effect.sleep(Duration.millis(HANDOFF_POLL_INTERVAL_MS)).pipe(
        Effect.andThen(svc.pollDestinationClaim(state.offerId)),
        Effect.forever,
      ),
    ),
  )
  .on(HandoffWorkflowState.claiming, HandoffWorkflowEvents.ClaimGranted, () =>
    HandoffWorkflowState.idle({ notice: "granted" }),
  )
  .on(HandoffWorkflowState.claiming, HandoffWorkflowEvents.ClaimFailed, () =>
    HandoffWorkflowState.idle({ notice: null }),
  )
  .on(HandoffWorkflowState.claiming, HandoffWorkflowEvents.OfferExpired, () =>
    HandoffWorkflowState.idle({ notice: "expired" }),
  )
  .on(HandoffWorkflowState.claiming, HandoffWorkflowEvents.Reset, () =>
    HandoffWorkflowState.idle({ notice: null }),
  )
  .on(HandoffWorkflowState.remote, HandoffWorkflowEvents.OfferPublished, ({ event }) =>
    HandoffWorkflowState.offering({
      offerId: event.offerId,
      expiresAfterMs: event.expiresAfterMs,
    }),
  )
  .on(HandoffWorkflowState.remote, HandoffWorkflowEvents.RemoteExited, () =>
    HandoffWorkflowState.idle({ notice: null }),
  )
  .on(HandoffWorkflowState.remote, HandoffWorkflowEvents.Reset, () =>
    HandoffWorkflowState.idle({ notice: null }),
  );

export type HandoffConnectionSnapshot = typeof HandoffConnectionState.Type;
export type HandoffWorkflowSnapshot = typeof HandoffWorkflowState.Type;
export type HandoffMachinePhase = "idle" | "offering" | "confirming" | "claiming" | "remote";
export type HandoffConnectionPhase = "disconnected" | "connected" | "reconnecting";

export const phaseOfWorkflow = (snapshot: HandoffWorkflowSnapshot): HandoffMachinePhase =>
  snapshot._tag;

export const connectionPhaseOf = (snapshot: HandoffConnectionSnapshot): HandoffConnectionPhase =>
  snapshot._tag;

export const noticeOfWorkflow = (snapshot: HandoffWorkflowSnapshot): string | null =>
  snapshot._tag === "idle" ? snapshot.notice : null;

export const claimingOfferIdOfWorkflow = (snapshot: HandoffWorkflowSnapshot): string | null =>
  snapshot._tag === "claiming" ? snapshot.offerId : null;

export const startHandoffConnectionMachine = () => Actor.make(HandoffConnectionMachine);
export const startHandoffWorkflowMachine = () => Actor.make(HandoffWorkflowMachine);
