import { LocalMachine, Machine } from "@typeonce/effect-machine";
import { Duration, Schema } from "effect";
import { runMachineSync } from "./machine-runtime.ts";

export const AUDIO_STALL_TIMEOUT_MS = 3000;

export const ConnectivityReasonSchema = Schema.Literals(["network", "audio"]);
export type ConnectivityReason = typeof ConnectivityReasonSchema.Type;

export const OfflinePlaybackModeSchema = Schema.Literals(["none", "local", "paused", "looping"]);
export type OfflinePlaybackMode = typeof OfflinePlaybackModeSchema.Type;

export const ConnectivityRoot = Machine.state({
  states: {
    online: {
      schema: Schema.TaggedStruct("online", {
        epoch: Schema.Number,
      }),
    },
    stalling: {
      schema: Schema.TaggedStruct("stalling", {
        epoch: Schema.Number,
        stallTimeoutMs: Schema.Number,
      }),
    },
    offline: {
      schema: Schema.TaggedStruct("offline", {
        epoch: Schema.Number,
        reason: ConnectivityReasonSchema,
        mode: OfflinePlaybackModeSchema,
      }),
    },
  },
});

export const ConnectivityEvents = Machine.events({
  NetworkOffline: {},
  NetworkOnline: {},
  AudioError: {},
  AudioStallStarted: { stallTimeoutMs: Schema.Number },
  AudioStallCanceled: {},
  AudioProgress: {},
  StallTimedOut: {},
  FailoverLocal: {},
  FailoverPaused: {},
  FailoverLooping: {},
});

export const ConnectivityMachine = Machine.make({
  root: ConnectivityRoot,
  events: ConnectivityEvents,
  timers: {
    stallTimeout: (ms: number) => Duration.millis(Math.max(1, ms)),
  },
}).handle({
  initial: {
    target: "online",
    data: () => ({ _tag: "online", epoch: 1 }),
  },
  states: {
    online: {
      on: {
        NetworkOffline: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch + 1,
            reason: "network",
            mode: "none",
          }),
        },
        AudioError: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch + 1,
            reason: "audio",
            mode: "none",
          }),
        },
        AudioStallStarted: {
          target: "stalling",
          data: ({ state, event }) => ({
            _tag: "stalling",
            epoch: state.epoch,
            stallTimeoutMs: event.stallTimeoutMs,
          }),
        },
      },
    },
    stalling: {
      invoke: {
        src: "stallTimeout",
        input: ({ state }) => state.stallTimeoutMs,
        onDone: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch + 1,
            reason: "audio",
            mode: "none",
          }),
        },
      },
      on: {
        AudioProgress: {
          target: "online",
          data: ({ state }) => ({ _tag: "online", epoch: state.epoch }),
        },
        AudioStallCanceled: {
          target: "online",
          data: ({ state }) => ({ _tag: "online", epoch: state.epoch }),
        },
        NetworkOffline: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch + 1,
            reason: "network",
            mode: "none",
          }),
        },
        AudioError: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch + 1,
            reason: "audio",
            mode: "none",
          }),
        },
        StallTimedOut: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch + 1,
            reason: "audio",
            mode: "none",
          }),
        },
      },
    },
    offline: {
      on: {
        NetworkOnline: {
          target: "online",
          data: ({ state }) => ({ _tag: "online", epoch: state.epoch + 1 }),
        },
        AudioProgress: {
          target: "online",
          data: ({ state }) => ({ _tag: "online", epoch: state.epoch + 1 }),
        },
        FailoverLocal: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch,
            reason: state.reason,
            mode: "local",
          }),
        },
        FailoverPaused: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch,
            reason: state.reason,
            mode: "paused",
          }),
        },
        FailoverLooping: {
          target: "offline",
          data: ({ state }) => ({
            _tag: "offline",
            epoch: state.epoch,
            reason: state.reason,
            mode: "looping",
          }),
        },
      },
    },
  },
});

const initialOnlineSnapshot = () => runMachineSync(Machine.planInitial(ConnectivityMachine)).state;

export type ConnectivitySnapshot = ReturnType<typeof initialOnlineSnapshot>;
export type ConnectivityEvent = Machine.Machine.EventInput<
  Machine.Machine.Event<typeof ConnectivityMachine>
>;

export const initialConnectivitySnapshot = (startOnline: boolean): ConnectivitySnapshot => {
  const online = initialOnlineSnapshot();
  if (startOnline) return online;
  return runMachineSync(
    Machine.plan(ConnectivityMachine, online, ConnectivityEvents.NetworkOffline()),
  ).next;
};

export const transitionConnectivity = (
  snapshot: ConnectivitySnapshot,
  event: ConnectivityEvent,
): { readonly next: ConnectivitySnapshot; readonly changed: boolean } => {
  const planned = runMachineSync(Machine.plan(ConnectivityMachine, snapshot, event));
  return {
    next: planned.next,
    changed: planned.microsteps.some((step) => step.changed),
  };
};

export const startConnectivityMachine = () => LocalMachine.start(ConnectivityMachine);
