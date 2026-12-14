import { Clock, Duration, Effect, Exit, Scope } from "effect";
import { owner } from "sigil/host";
import type { MachineHandle, Senders, Tagged } from "sigil/machine";
import { watch } from "sigil/signal";

export interface BrowserMachineHost<S extends Tagged, E extends Tagged> {
  readonly state: () => S;
  readonly send: Senders<E>;
  readonly subscribe: (listener: (state: S) => void) => () => void;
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

export const runMachineSync = <A, E>(effect: Effect.Effect<A, E>): A => Effect.runSync(effect);

export const startBrowserMachine = <S extends Tagged, E extends Tagged, StartError>(
  startHandle: Effect.Effect<MachineHandle<S, E>, StartError, Scope.Scope>,
  clockDeps?: Partial<BrowserClockDeps>,
): BrowserMachineHost<S, E> => {
  const clock = makeBrowserClock(clockDeps);
  const scope = Effect.runSync(Scope.make());
  const handle = Effect.runSync(
    startHandle.pipe(Effect.provideService(Clock.Clock, clock), Scope.provide(scope)),
  );

  let latest = handle.state();
  let disposed = false;
  const listeners = new Set<(state: S) => void>();

  const disposeOwner = owner((dispose) => {
    watch(() => {
      const next = handle.state();
      if (disposed || Object.is(next, latest)) return;
      latest = next;
      for (const listener of listeners) {
        listener(next);
      }
    });
    return dispose;
  });

  return {
    state: () => (disposed ? latest : handle.state()),
    send: handle.send,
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
      disposeOwner();
      Effect.runFork(Scope.close(scope, Exit.void).pipe(Effect.ignore));
    },
  };
};
