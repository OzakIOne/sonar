import { LocalMachine, Machine } from "@typeonce/effect-machine";
import { Schema } from "effect";

export const PlaybackStatusSchema = Schema.Literals(["idle", "loading", "ready", "error"]);
export type LifecyclePlaybackStatus = typeof PlaybackStatusSchema.Type;

export const PlayerLifecycleRoot = Machine.state({
  states: {
    idle: {
      schema: Schema.TaggedStruct("idle", {
        playing: Schema.Literal(false),
      }),
    },
    loading: {
      schema: Schema.TaggedStruct("loading", {
        playing: Schema.Boolean,
      }),
    },
    ready: {
      schema: Schema.TaggedStruct("ready", {
        playing: Schema.Boolean,
      }),
    },
    error: {
      schema: Schema.TaggedStruct("error", {
        playing: Schema.Literal(false),
      }),
    },
  },
});

export const PlayerLifecycleEvents = Machine.events({
  LoadStarted: {},
  BecameReady: {},
  PlaybackStarted: {},
  PlaybackPaused: {},
  PlaybackFailed: {},
  Reset: {},
});

export const PlayerLifecycleMachine = Machine.make({
  id: "PlayerLifecycle",
  root: PlayerLifecycleRoot,
  events: PlayerLifecycleEvents,
}).handle({
  initial: {
    target: "idle",
    data: () => ({ _tag: "idle", playing: false }),
  },
  states: {
    idle: {
      on: {
        LoadStarted: {
          target: "loading",
          data: () => ({ _tag: "loading", playing: false }),
        },
        BecameReady: {
          target: "ready",
          data: () => ({ _tag: "ready", playing: false }),
        },
        PlaybackStarted: {
          target: "ready",
          data: () => ({ _tag: "ready", playing: true }),
        },
        PlaybackFailed: {
          target: "error",
          data: () => ({ _tag: "error", playing: false }),
        },
      },
    },
    loading: {
      on: {
        BecameReady: {
          target: "ready",
          data: ({ state }) => ({ _tag: "ready", playing: state.playing }),
        },
        PlaybackStarted: {
          target: "loading",
          data: () => ({ _tag: "loading", playing: true }),
        },
        PlaybackPaused: {
          target: "loading",
          data: () => ({ _tag: "loading", playing: false }),
        },
        PlaybackFailed: {
          target: "error",
          data: () => ({ _tag: "error", playing: false }),
        },
        Reset: {
          target: "idle",
          data: () => ({ _tag: "idle", playing: false }),
        },
      },
    },
    ready: {
      on: {
        LoadStarted: {
          target: "loading",
          data: ({ state }) => ({ _tag: "loading", playing: state.playing }),
        },
        PlaybackStarted: {
          target: "ready",
          data: () => ({ _tag: "ready", playing: true }),
        },
        PlaybackPaused: {
          target: "ready",
          data: () => ({ _tag: "ready", playing: false }),
        },
        PlaybackFailed: {
          target: "error",
          data: () => ({ _tag: "error", playing: false }),
        },
        Reset: {
          target: "idle",
          data: () => ({ _tag: "idle", playing: false }),
        },
      },
    },
    error: {
      on: {
        LoadStarted: {
          target: "loading",
          data: () => ({ _tag: "loading", playing: false }),
        },
        BecameReady: {
          target: "ready",
          data: () => ({ _tag: "ready", playing: false }),
        },
        PlaybackStarted: {
          target: "ready",
          data: () => ({ _tag: "ready", playing: true }),
        },
        Reset: {
          target: "idle",
          data: () => ({ _tag: "idle", playing: false }),
        },
      },
    },
  },
});

export type PlayerLifecycleSnapshot = Machine.Machine.Snapshot<
  Machine.Machine.States<typeof PlayerLifecycleMachine>
>;
export type PlayerLifecycleEvent = Machine.Machine.EventInput<
  Machine.Machine.Event<typeof PlayerLifecycleMachine>
>;

export const lifecycleStatusOf = (snapshot: PlayerLifecycleSnapshot): LifecyclePlaybackStatus =>
  snapshot.state.value._tag;

export const lifecyclePlayingOf = (snapshot: PlayerLifecycleSnapshot): boolean =>
  snapshot.state.value.playing;

export const startPlayerLifecycleMachine = () => LocalMachine.start(PlayerLifecycleMachine);
