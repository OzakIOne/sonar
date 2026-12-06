import { LocalMachine, Machine } from "@typeonce/effect-machine";
import { Context, Data, Duration, Effect, Schema } from "effect";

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

export const HandoffRoot = Machine.state({
  type: "parallel",
  states: {
    connection: {
      states: {
        disconnected: {},
        connected: {
          schema: Schema.TaggedStruct("connected", {
            proof: Schema.String,
          }),
        },
        reconnecting: {
          schema: Schema.TaggedStruct("reconnecting", {
            proof: Schema.String,
          }),
        },
      },
    },
    workflow: {
      states: {
        idle: {
          schema: Schema.TaggedStruct("idle", {
            notice: Schema.NullOr(Schema.String),
          }),
        },
        offering: {
          schema: Schema.TaggedStruct("offering", {
            offerId: Schema.String,
            expiresAfterMs: Schema.Number,
          }),
        },
        confirming: {
          schema: Schema.TaggedStruct("confirming", {
            offerId: Schema.String,
            requestId: Schema.String,
            expiresAfterMs: Schema.Number,
          }),
        },
        claiming: {
          schema: Schema.TaggedStruct("claiming", {
            offerId: Schema.String,
          }),
        },
        remote: {
          schema: Schema.TaggedStruct("remote", {
            offerId: Schema.String,
            destinationName: Schema.String,
          }),
        },
      },
    },
  },
});

export const HandoffEvents = Machine.events({
  ConnectionStarted: {
    proof: Schema.String,
  },
  OfferPublished: {
    offerId: Schema.String,
    expiresAfterMs: Schema.Number,
  },
  ClaimStarted: {
    offerId: Schema.String,
  },
  ConfirmStarted: {
    offerId: Schema.String,
    requestId: Schema.String,
  },
  ConfirmSucceeded: {
    offerId: Schema.String,
    destinationName: Schema.String,
  },
  ConfirmFailedTransient: {},
  ConfirmFailedTerminal: {},
  ClaimGranted: {},
  ClaimFailed: {},
  OfferExpired: {},
  RemoteExited: {},
  Reset: {},
});

const runEventStreamEffect = (
  proof: string,
): Effect.Effect<void, HandoffStreamError, HandoffEffects> =>
  Effect.flatMap(HandoffEffects, (svc) => svc.runEventStream(proof));

const pollSourceOfferEffect = (offerId: string): Effect.Effect<never, never, HandoffEffects> =>
  Effect.flatMap(HandoffEffects, (svc) =>
    Effect.sleep(Duration.millis(HANDOFF_POLL_INTERVAL_MS)).pipe(
      Effect.andThen(svc.pollSourceOffer(offerId)),
      Effect.forever,
    ),
  );

const pollDestinationClaimEffect = (offerId: string): Effect.Effect<never, never, HandoffEffects> =>
  Effect.flatMap(HandoffEffects, (svc) =>
    Effect.sleep(Duration.millis(HANDOFF_POLL_INTERVAL_MS)).pipe(
      Effect.andThen(svc.pollDestinationClaim(offerId)),
      Effect.forever,
    ),
  );

export const HandoffMachine = Machine.make({
  id: "Handoff",
  root: HandoffRoot,
  events: HandoffEvents,
  effects: {
    sseEvents: runEventStreamEffect,
    sourceOfferPoll: pollSourceOfferEffect,
    destinationClaimPoll: pollDestinationClaimEffect,
  },
  timers: {
    offerExpiry: (ms: number) => Duration.millis(Math.max(1, ms)),
    sseReconnect: Duration.millis(HANDOFF_SSE_RECONNECT_MS),
  },
}).handle({
  states: {
    connection: {
      initial: { target: "connection.disconnected" },
      states: {
        disconnected: {
          on: {
            ConnectionStarted: {
              target: "connection.connected",
              data: ({ event }) => ({ _tag: "connected", proof: event.proof }),
            },
          },
        },
        connected: {
          invoke: {
            src: "sseEvents",
            input: ({ state }) => state.proof,
            onDone: {
              target: "connection.reconnecting",
              data: ({ state }) => ({ _tag: "reconnecting", proof: state.proof }),
            },
            onFailure: {
              branches: [
                { target: "connection.disconnected" },
                { target: "connection.reconnecting" },
              ],
              resolve: ({ state, error, select }) =>
                error.fatal
                  ? select.target("connection.disconnected")
                  : select.target("connection.reconnecting", {
                      data: { _tag: "reconnecting", proof: state.proof },
                    }),
            },
          },
          on: {
            ConnectionStarted: {
              target: "connection.connected",
              reenter: true,
              data: ({ event }) => ({ _tag: "connected", proof: event.proof }),
            },
            Reset: {
              target: "connection.disconnected",
            },
          },
        },
        reconnecting: {
          invoke: {
            src: "sseReconnect",
            onDone: {
              target: "connection.connected",
              data: ({ state }) => ({ _tag: "connected", proof: state.proof }),
            },
          },
          on: {
            ConnectionStarted: {
              target: "connection.connected",
              data: ({ event }) => ({ _tag: "connected", proof: event.proof }),
            },
            Reset: {
              target: "connection.disconnected",
            },
          },
        },
      },
    },
    workflow: {
      initial: {
        target: "workflow.idle",
        data: () => ({ _tag: "idle", notice: null }),
      },
      states: {
        idle: {
          on: {
            OfferPublished: {
              target: "workflow.offering",
              data: ({ event }) => ({
                _tag: "offering",
                offerId: event.offerId,
                expiresAfterMs: event.expiresAfterMs,
              }),
            },
            ClaimStarted: {
              target: "workflow.claiming",
              data: ({ event }) => ({ _tag: "claiming", offerId: event.offerId }),
            },
            Reset: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: null }),
            },
          },
        },
        offering: {
          invoke: [
            {
              src: "offerExpiry",
              input: ({ state }) => state.expiresAfterMs,
              onDone: {
                target: "workflow.idle",
                data: () => ({ _tag: "idle", notice: "expired" }),
              },
            },
            {
              src: "sourceOfferPoll",
              input: ({ state }) => state.offerId,
            },
          ],
          on: {
            OfferPublished: {
              target: "workflow.offering",
              reenter: true,
              data: ({ event }) => ({
                _tag: "offering",
                offerId: event.offerId,
                expiresAfterMs: event.expiresAfterMs,
              }),
            },
            ConfirmStarted: {
              target: "workflow.confirming",
              data: ({ state, event }) => ({
                _tag: "confirming",
                offerId: event.offerId,
                requestId: event.requestId,
                expiresAfterMs: state.expiresAfterMs,
              }),
            },
            ConfirmSucceeded: {
              target: "workflow.remote",
              data: ({ event }) => ({
                _tag: "remote",
                offerId: event.offerId,
                destinationName: event.destinationName,
              }),
            },
            ClaimStarted: {
              target: "workflow.claiming",
              data: ({ event }) => ({ _tag: "claiming", offerId: event.offerId }),
            },
            OfferExpired: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: "expired" }),
            },
            Reset: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: null }),
            },
          },
        },
        confirming: {
          on: {
            ConfirmSucceeded: {
              target: "workflow.remote",
              data: ({ event }) => ({
                _tag: "remote",
                offerId: event.offerId,
                destinationName: event.destinationName,
              }),
            },
            ConfirmFailedTransient: {
              target: "workflow.offering",
              data: ({ state }) => ({
                _tag: "offering",
                offerId: state.offerId,
                expiresAfterMs: state.expiresAfterMs,
              }),
            },
            ConfirmFailedTerminal: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: null }),
            },
            OfferExpired: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: "expired" }),
            },
            Reset: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: null }),
            },
          },
        },
        claiming: {
          invoke: {
            src: "destinationClaimPoll",
            input: ({ state }) => state.offerId,
          },
          on: {
            ClaimGranted: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: "granted" }),
            },
            ClaimFailed: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: null }),
            },
            OfferExpired: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: "expired" }),
            },
            Reset: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: null }),
            },
          },
        },
        remote: {
          on: {
            OfferPublished: {
              target: "workflow.offering",
              data: ({ event }) => ({
                _tag: "offering",
                offerId: event.offerId,
                expiresAfterMs: event.expiresAfterMs,
              }),
            },
            RemoteExited: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: null }),
            },
            Reset: {
              target: "workflow.idle",
              data: () => ({ _tag: "idle", notice: null }),
            },
          },
        },
      },
    },
  },
});

export type HandoffSnapshot = Machine.Machine.Snapshot<
  Machine.Machine.States<typeof HandoffMachine>
>;
export type HandoffEvent = Machine.Machine.EventInput<Machine.Machine.Event<typeof HandoffMachine>>;
export type HandoffMachinePhase = "idle" | "offering" | "confirming" | "claiming" | "remote";
export type HandoffConnectionPhase = "disconnected" | "connected" | "reconnecting";

export const phaseOfSnapshot = (snapshot: HandoffSnapshot): HandoffMachinePhase => {
  const workflowPath = snapshot.states.workflow.state.path;
  if (workflowPath === "workflow.offering") return "offering";
  if (workflowPath === "workflow.confirming") return "confirming";
  if (workflowPath === "workflow.claiming") return "claiming";
  if (workflowPath === "workflow.remote") return "remote";
  return "idle";
};

export const connectionPhaseOfSnapshot = (snapshot: HandoffSnapshot): HandoffConnectionPhase => {
  const connectionPath = snapshot.states.connection.state.path;
  if (connectionPath === "connection.connected") return "connected";
  if (connectionPath === "connection.reconnecting") return "reconnecting";
  return "disconnected";
};

export const noticeOfSnapshot = (snapshot: HandoffSnapshot): string | null => {
  const workflowState = snapshot.states.workflow.state;
  return workflowState.path === "workflow.idle" ? workflowState.value.notice : null;
};

export const claimingOfferIdOfSnapshot = (snapshot: HandoffSnapshot): string | null => {
  const workflowState = snapshot.states.workflow.state;
  return workflowState.path === "workflow.claiming" ? workflowState.value.offerId : null;
};

export const startHandoffMachine = () => LocalMachine.start(HandoffMachine);
