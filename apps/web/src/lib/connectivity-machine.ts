import { Schema } from "effect";
import { Actor, Event, Machine, State } from "sigil/machine";

export const AUDIO_STALL_TIMEOUT_MS = 3000;

export const ConnectivityReasonSchema = Schema.Literals(["network", "audio"]);
export type ConnectivityReason = typeof ConnectivityReasonSchema.Type;

export const OfflinePlaybackModeSchema = Schema.Literals(["none", "local", "paused", "looping"]);
export type OfflinePlaybackMode = typeof OfflinePlaybackModeSchema.Type;

export const ConnectivityState = State({
  online: { epoch: Schema.Number },
  stalling: { epoch: Schema.Number, stallTimeoutMs: Schema.Number },
  offline: {
    epoch: Schema.Number,
    reason: ConnectivityReasonSchema,
    mode: OfflinePlaybackModeSchema,
  },
});

export const ConnectivityEvents = Event({
  NetworkOffline: {},
  NetworkOnline: {},
  AudioError: {},
  AudioStallStarted: { stallTimeoutMs: Schema.Number },
  AudioStallCanceled: {},
  AudioProgress: {},
  FailoverLocal: {},
  FailoverPaused: {},
  FailoverLooping: {},
  $StallTimedOut: {},
});

export const ConnectivityMachine = Machine.make({
  name: "Connectivity",
  state: ConnectivityState,
  event: ConnectivityEvents,
  initial: ConnectivityState.online({ epoch: 1 }),
})
  .on(ConnectivityState.online, ConnectivityEvents.NetworkOffline, ({ state }) =>
    ConnectivityState.offline({
      epoch: state.epoch + 1,
      reason: "network",
      mode: "none",
    }),
  )
  .on(ConnectivityState.online, ConnectivityEvents.AudioError, ({ state }) =>
    ConnectivityState.offline({
      epoch: state.epoch + 1,
      reason: "audio",
      mode: "none",
    }),
  )
  .on(ConnectivityState.online, ConnectivityEvents.AudioStallStarted, ({ state, event }) =>
    ConnectivityState.stalling({
      epoch: state.epoch,
      stallTimeoutMs: event.stallTimeoutMs,
    }),
  )
  .timeout(ConnectivityState.stalling, {
    duration: (state) => Math.max(1, state.stallTimeoutMs),
    event: ConnectivityEvents.$StallTimedOut,
  })
  .on(ConnectivityState.stalling, ConnectivityEvents.$StallTimedOut, ({ state }) =>
    ConnectivityState.offline({
      epoch: state.epoch + 1,
      reason: "audio",
      mode: "none",
    }),
  )
  .on(ConnectivityState.stalling, ConnectivityEvents.AudioProgress, ({ state }) =>
    ConnectivityState.online({ epoch: state.epoch }),
  )
  .on(ConnectivityState.stalling, ConnectivityEvents.AudioStallCanceled, ({ state }) =>
    ConnectivityState.online({ epoch: state.epoch }),
  )
  .on(ConnectivityState.stalling, ConnectivityEvents.NetworkOffline, ({ state }) =>
    ConnectivityState.offline({
      epoch: state.epoch + 1,
      reason: "network",
      mode: "none",
    }),
  )
  .on(ConnectivityState.stalling, ConnectivityEvents.AudioError, ({ state }) =>
    ConnectivityState.offline({
      epoch: state.epoch + 1,
      reason: "audio",
      mode: "none",
    }),
  )
  .on(ConnectivityState.offline, ConnectivityEvents.NetworkOnline, ({ state }) =>
    ConnectivityState.online({ epoch: state.epoch + 1 }),
  )
  .on(ConnectivityState.offline, ConnectivityEvents.AudioProgress, ({ state }) =>
    ConnectivityState.online({ epoch: state.epoch + 1 }),
  )
  .on(ConnectivityState.offline, ConnectivityEvents.FailoverLocal, ({ state }) =>
    ConnectivityState.offline({
      epoch: state.epoch,
      reason: state.reason,
      mode: "local",
    }),
  )
  .on(ConnectivityState.offline, ConnectivityEvents.FailoverPaused, ({ state }) =>
    ConnectivityState.offline({
      epoch: state.epoch,
      reason: state.reason,
      mode: "paused",
    }),
  )
  .on(ConnectivityState.offline, ConnectivityEvents.FailoverLooping, ({ state }) =>
    ConnectivityState.offline({
      epoch: state.epoch,
      reason: state.reason,
      mode: "looping",
    }),
  );

export type ConnectivitySnapshot = typeof ConnectivityState.Type;
export type ConnectivityEvent = typeof ConnectivityEvents.Type;

export const startConnectivityMachine = () => Actor.make(ConnectivityMachine);
