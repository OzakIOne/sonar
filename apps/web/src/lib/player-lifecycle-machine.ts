import { Schema } from "effect";
import { Actor, Event, Machine, State } from "sigil/machine";

export const PlaybackStatusSchema = Schema.Literals(["idle", "loading", "ready", "error"]);
export type LifecyclePlaybackStatus = typeof PlaybackStatusSchema.Type;

export const PlayerLifecycleState = State({
  idle: { playing: Schema.Literal(false) },
  loading: { playing: Schema.Boolean },
  ready: { playing: Schema.Boolean },
  error: { playing: Schema.Literal(false) },
});

export const PlayerLifecycleEvents = Event({
  LoadStarted: {},
  BecameReady: {},
  PlaybackStarted: {},
  PlaybackPaused: {},
  PlaybackFailed: {},
  Reset: {},
});

export const PlayerLifecycleMachine = Machine.make({
  name: "PlayerLifecycle",
  state: PlayerLifecycleState,
  event: PlayerLifecycleEvents,
  initial: PlayerLifecycleState.idle({ playing: false }),
})
  .on(PlayerLifecycleState.idle, PlayerLifecycleEvents.LoadStarted, () =>
    PlayerLifecycleState.loading({ playing: false }),
  )
  .on(PlayerLifecycleState.idle, PlayerLifecycleEvents.BecameReady, () =>
    PlayerLifecycleState.ready({ playing: false }),
  )
  .on(PlayerLifecycleState.idle, PlayerLifecycleEvents.PlaybackStarted, () =>
    PlayerLifecycleState.ready({ playing: true }),
  )
  .on(PlayerLifecycleState.idle, PlayerLifecycleEvents.PlaybackFailed, () =>
    PlayerLifecycleState.error({ playing: false }),
  )
  .on(PlayerLifecycleState.loading, PlayerLifecycleEvents.BecameReady, ({ state }) =>
    PlayerLifecycleState.ready({ playing: state.playing }),
  )
  .on(PlayerLifecycleState.loading, PlayerLifecycleEvents.PlaybackStarted, () =>
    PlayerLifecycleState.loading({ playing: true }),
  )
  .on(PlayerLifecycleState.loading, PlayerLifecycleEvents.PlaybackPaused, () =>
    PlayerLifecycleState.loading({ playing: false }),
  )
  .on(PlayerLifecycleState.loading, PlayerLifecycleEvents.PlaybackFailed, () =>
    PlayerLifecycleState.error({ playing: false }),
  )
  .on(PlayerLifecycleState.loading, PlayerLifecycleEvents.Reset, () =>
    PlayerLifecycleState.idle({ playing: false }),
  )
  .on(PlayerLifecycleState.ready, PlayerLifecycleEvents.LoadStarted, ({ state }) =>
    PlayerLifecycleState.loading({ playing: state.playing }),
  )
  .on(PlayerLifecycleState.ready, PlayerLifecycleEvents.PlaybackStarted, () =>
    PlayerLifecycleState.ready({ playing: true }),
  )
  .on(PlayerLifecycleState.ready, PlayerLifecycleEvents.PlaybackPaused, () =>
    PlayerLifecycleState.ready({ playing: false }),
  )
  .on(PlayerLifecycleState.ready, PlayerLifecycleEvents.PlaybackFailed, () =>
    PlayerLifecycleState.error({ playing: false }),
  )
  .on(PlayerLifecycleState.ready, PlayerLifecycleEvents.Reset, () =>
    PlayerLifecycleState.idle({ playing: false }),
  )
  .on(PlayerLifecycleState.error, PlayerLifecycleEvents.LoadStarted, () =>
    PlayerLifecycleState.loading({ playing: false }),
  )
  .on(PlayerLifecycleState.error, PlayerLifecycleEvents.BecameReady, () =>
    PlayerLifecycleState.ready({ playing: false }),
  )
  .on(PlayerLifecycleState.error, PlayerLifecycleEvents.PlaybackStarted, () =>
    PlayerLifecycleState.ready({ playing: true }),
  )
  .on(PlayerLifecycleState.error, PlayerLifecycleEvents.Reset, () =>
    PlayerLifecycleState.idle({ playing: false }),
  );

export type PlayerLifecycleSnapshot = typeof PlayerLifecycleState.Type;
export type PlayerLifecycleEvent = typeof PlayerLifecycleEvents.Type;

export const lifecycleStatusOf = (snapshot: PlayerLifecycleSnapshot): LifecyclePlaybackStatus =>
  snapshot._tag;

export const lifecyclePlayingOf = (snapshot: PlayerLifecycleSnapshot): boolean => snapshot.playing;

export const startPlayerLifecycleMachine = () => Actor.make(PlayerLifecycleMachine);
