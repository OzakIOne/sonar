import { LocalMachine, Machine } from "@typeonce/effect-machine";
import { Duration, Schema } from "effect";
import { runMachineSync } from "./machine-runtime.ts";

export const DEFAULT_OFFER_EXPIRY_MS = 60_000;

export const HandoffRoot = Machine.state({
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
});

export const HandoffEvents = Machine.events({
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

export const HandoffMachine = Machine.make({
  root: HandoffRoot,
  events: HandoffEvents,
  timers: {
    offerExpiry: (ms: number) => Duration.millis(Math.max(1, ms)),
  },
}).handle({
  initial: {
    target: "idle",
    data: () => ({ _tag: "idle", notice: null }),
  },
  states: {
    idle: {
      on: {
        OfferPublished: {
          target: "offering",
          data: ({ event }) => ({
            _tag: "offering",
            offerId: event.offerId,
            expiresAfterMs: event.expiresAfterMs,
          }),
        },
        ClaimStarted: {
          target: "claiming",
          data: ({ event }) => ({ _tag: "claiming", offerId: event.offerId }),
        },
        Reset: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: null }),
        },
      },
    },
    offering: {
      invoke: {
        src: "offerExpiry",
        input: ({ state }) => state.expiresAfterMs,
        onDone: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: "expired" }),
        },
      },
      on: {
        OfferPublished: {
          target: "offering",
          data: ({ event }) => ({
            _tag: "offering",
            offerId: event.offerId,
            expiresAfterMs: event.expiresAfterMs,
          }),
        },
        ConfirmStarted: {
          target: "confirming",
          data: ({ state, event }) => ({
            _tag: "confirming",
            offerId: event.offerId,
            requestId: event.requestId,
            expiresAfterMs: state.expiresAfterMs,
          }),
        },
        ConfirmSucceeded: {
          target: "remote",
          data: ({ event }) => ({
            _tag: "remote",
            offerId: event.offerId,
            destinationName: event.destinationName,
          }),
        },
        ClaimStarted: {
          target: "claiming",
          data: ({ event }) => ({ _tag: "claiming", offerId: event.offerId }),
        },
        OfferExpired: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: "expired" }),
        },
        Reset: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: null }),
        },
      },
    },
    confirming: {
      on: {
        ConfirmSucceeded: {
          target: "remote",
          data: ({ event }) => ({
            _tag: "remote",
            offerId: event.offerId,
            destinationName: event.destinationName,
          }),
        },
        ConfirmFailedTransient: {
          target: "offering",
          data: ({ state }) => ({
            _tag: "offering",
            offerId: state.offerId,
            expiresAfterMs: state.expiresAfterMs,
          }),
        },
        ConfirmFailedTerminal: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: null }),
        },
        OfferExpired: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: "expired" }),
        },
        Reset: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: null }),
        },
      },
    },
    claiming: {
      on: {
        ClaimGranted: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: "granted" }),
        },
        ClaimFailed: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: null }),
        },
        OfferExpired: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: "expired" }),
        },
        Reset: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: null }),
        },
      },
    },
    remote: {
      on: {
        OfferPublished: {
          target: "offering",
          data: ({ event }) => ({
            _tag: "offering",
            offerId: event.offerId,
            expiresAfterMs: event.expiresAfterMs,
          }),
        },
        RemoteExited: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: null }),
        },
        Reset: {
          target: "idle",
          data: () => ({ _tag: "idle", notice: null }),
        },
      },
    },
  },
});

export const initialHandoffSnapshot = () =>
  runMachineSync(Machine.planInitial(HandoffMachine)).state;

export type HandoffSnapshot = ReturnType<typeof initialHandoffSnapshot>;
export type HandoffEvent = Machine.Machine.EventInput<Machine.Machine.Event<typeof HandoffMachine>>;
export type HandoffMachinePhase = "idle" | "offering" | "confirming" | "claiming" | "remote";

export const phaseOfSnapshot = (snapshot: HandoffSnapshot): HandoffMachinePhase =>
  snapshot.state.path;

export const transitionHandoff = (
  snapshot: HandoffSnapshot,
  event: HandoffEvent,
): { readonly next: HandoffSnapshot; readonly changed: boolean } => {
  const result = runMachineSync(Machine.plan(HandoffMachine, snapshot, event));
  return {
    next: result.next,
    changed: result.microsteps.some((step) => step.changed),
  };
};

export const startHandoffMachine = () => LocalMachine.start(HandoffMachine);
