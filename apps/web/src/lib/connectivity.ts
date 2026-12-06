import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";

export const AUDIO_STALL_TIMEOUT_MS = 3000;

export type ConnectivityReason = "network" | "audio";

export interface ConnectivityState {
  readonly online: boolean;
  readonly epoch: number;
  readonly reason: ConnectivityReason;
}

export interface ConnectivityDeps {
  readonly window?: Pick<Window, "addEventListener" | "removeEventListener">;
  readonly navigator?: Pick<Navigator, "onLine">;
  readonly setTimeout?: typeof globalThis.setTimeout;
  readonly clearTimeout?: typeof globalThis.clearTimeout;
  readonly stallTimeoutMs?: number;
}

export interface ConnectivityMonitor {
  readonly online: () => boolean;
  readonly epoch: () => number;
  readonly state: () => ConnectivityState;
  readonly changes: () => Stream.Stream<ConnectivityState>;
  readonly subscribe: (listener: (state: ConnectivityState) => void) => () => void;
  readonly reportAudioError: () => void;
  readonly reportAudioStallStart: () => void;
  readonly reportAudioProgress: () => void;
  readonly dispose: () => void;
}

export const createConnectivity = (deps?: ConnectivityDeps): ConnectivityMonitor => {
  const win = deps?.window ?? (typeof window === "undefined" ? undefined : window);
  const nav = deps?.navigator ?? (typeof navigator === "undefined" ? undefined : navigator);
  const schedule = deps?.setTimeout ?? globalThis.setTimeout;
  const cancel = deps?.clearTimeout ?? globalThis.clearTimeout;
  const stallTimeoutMs = deps?.stallTimeoutMs ?? AUDIO_STALL_TIMEOUT_MS;

  const initial: ConnectivityState = {
    online: nav?.onLine !== false,
    epoch: 1,
    reason: "network",
  };

  const stateAtom = Atom.make<ConnectivityState>(initial).pipe(Atom.keepAlive);
  const registry = AtomRegistry.make();
  registry.mount(stateAtom);

  const listeners = new Set<(state: ConnectivityState) => void>();
  let stallTimer: ReturnType<typeof globalThis.setTimeout> | undefined;

  const clearStallTimer = (): void => {
    if (stallTimer !== undefined) {
      cancel(stallTimer);
      stallTimer = undefined;
    }
  };

  const transition = (online: boolean, reason: ConnectivityReason): void => {
    clearStallTimer();
    const current = registry.get(stateAtom);
    if (current.online === online && current.reason === reason) return;
    const next: ConnectivityState = {
      online,
      epoch: current.online === online ? current.epoch : current.epoch + 1,
      reason,
    };
    registry.set(stateAtom, next);
    for (const listener of listeners) {
      listener(next);
    }
  };

  const onOffline = (): void => {
    transition(false, "network");
  };

  const onOnline = (): void => {
    transition(true, "network");
  };

  win?.addEventListener("offline", onOffline);
  win?.addEventListener("online", onOnline);

  const reportAudioError = (): void => {
    transition(false, "audio");
  };

  const reportAudioStallStart = (): void => {
    if (!registry.get(stateAtom).online) return;
    if (stallTimer !== undefined) return;
    stallTimer = schedule(() => {
      stallTimer = undefined;
      transition(false, "audio");
    }, stallTimeoutMs);
  };

  const reportAudioProgress = (): void => {
    clearStallTimer();
    const current = registry.get(stateAtom);
    if (!current.online) {
      transition(true, "network");
    }
  };

  const subscribe = (listener: (state: ConnectivityState) => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const dispose = (): void => {
    clearStallTimer();
    win?.removeEventListener("offline", onOffline);
    win?.removeEventListener("online", onOnline);
    listeners.clear();
  };

  return {
    online: () => registry.get(stateAtom).online,
    epoch: () => registry.get(stateAtom).epoch,
    state: () => registry.get(stateAtom),
    changes: () => AtomRegistry.toStream(registry, stateAtom),
    subscribe,
    reportAudioError,
    reportAudioStallStart,
    reportAudioProgress,
    dispose,
  };
};

export const connectivity = createConnectivity();
