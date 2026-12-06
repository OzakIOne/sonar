import type { Machine } from "@typeonce/effect-machine";
import { Clock, Duration, Effect, Exit, Scheduler, Scope, Stream } from "effect";

export interface BrowserMachineHost<State, Event> {
  readonly state: () => State;
  readonly send: (event: Event) => boolean;
  readonly subscribe: (listener: (state: State) => void) => () => void;
  readonly dispose: () => void;
}

export interface BrowserClockDeps {
  readonly setTimeout: typeof globalThis.setTimeout;
  readonly clearTimeout: typeof globalThis.clearTimeout;
}

export const makeBrowserClock = (deps?: Partial<BrowserClockDeps>): Clock.Clock => {
  const schedule = (fn: () => void, ms: number) =>
    (deps?.setTimeout ?? globalThis.setTimeout)(fn, ms);
  const cancel = (id: ReturnType<typeof globalThis.setTimeout>) =>
    (deps?.clearTimeout ?? globalThis.clearTimeout)(id);
  const nowMillis = () => Date.now();
  const nowNanos = () => BigInt(Date.now()) * 1_000_000n;
  return {
    currentTimeMillisUnsafe: nowMillis,
    currentTimeMillis: Effect.sync(nowMillis),
    monotonicTimeNanosUnsafe: nowNanos,
    monotonicTimeNanos: Effect.sync(nowNanos),
    currentTimeNanosUnsafe: nowNanos,
    currentTimeNanos: Effect.sync(nowNanos),
    sleep: (duration) =>
      Effect.callback<void>((resume) => {
        const ms = Math.max(0, Math.ceil(Duration.toMillis(duration)));
        const id = schedule(() => {
          resume(Effect.void);
        }, ms);
        return Effect.sync(() => {
          cancel(id);
        });
      }),
  };
};

const makeSyncImmediate = (): ((fn: () => void) => () => void) => {
  const queue: Array<() => void> = [];
  let draining = false;
  return (fn) => {
    let cancelled = false;
    queue.push(() => {
      if (!cancelled) fn();
    });
    if (!draining) {
      draining = true;
      try {
        while (queue.length > 0) {
          const next = queue.shift();
          next?.();
        }
      } finally {
        draining = false;
      }
    }
    return () => {
      cancelled = true;
    };
  };
};

export const runMachineSync = <A, E>(effect: Effect.Effect<A, E>): A => Effect.runSync(effect);

export const startBrowserMachine = <State, Event, Error, Output, Emitted, StartError>(
  startRef: Effect.Effect<
    Machine.MachineRef<State, Event, Error, Output, Emitted>,
    StartError,
    Scope.Scope
  >,
  clockDeps?: Partial<BrowserClockDeps>,
): BrowserMachineHost<State, Event> => {
  const clock = makeBrowserClock(clockDeps);
  const scheduler = new Scheduler.MixedScheduler("sync", makeSyncImmediate());
  const scope = Effect.runSync(Scope.make());
  const withRuntime = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    effect.pipe(
      Effect.provideService(Clock.Clock, clock),
      Effect.provideService(Scheduler.Scheduler, scheduler),
    );
  const ref = Effect.runSync(withRuntime(startRef.pipe(Scope.provide(scope))));

  let latest = Effect.runSync(ref.state);
  let disposed = false;
  const listeners = new Set<(state: State) => void>();

  const notify = (next: State): void => {
    if (disposed || Object.is(next, latest)) return;
    latest = next;
    for (const listener of listeners) {
      listener(next);
    }
  };

  Effect.runFork(
    withRuntime(
      Stream.runForEach(ref.changes, (runtimeSnap) =>
        Effect.sync(() => {
          notify(runtimeSnap.state);
        }),
      ).pipe(Effect.ignore, Scope.provide(scope)),
    ),
  );

  return {
    state: () => {
      if (!disposed) {
        const current = Effect.runSync(ref.state);
        if (!Object.is(current, latest)) {
          latest = current;
        }
      }
      return latest;
    },
    send: (event) => {
      if (disposed) return false;
      const before = latest;
      Effect.runSync(withRuntime(Effect.ignore(ref.send(event))));
      const after = Effect.runSync(ref.state);
      notify(after);
      return !Object.is(before, after);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      Effect.runFork(Scope.close(scope, Exit.void).pipe(Effect.ignore));
    },
  };
};
