import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  AUDIO_STALL_TIMEOUT_MS,
  ConnectivityEvents,
  initialConnectivitySnapshot,
  transitionConnectivity,
  type ConnectivityEvent,
  type ConnectivityReason,
  type ConnectivitySnapshot,
} from "./connectivity-machine.ts";

export { AUDIO_STALL_TIMEOUT_MS, type ConnectivityReason };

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
  readonly subscribe: (listener: (state: ConnectivityState) => void) => () => void;
  readonly reportAudioError: () => void;
  readonly reportAudioStallStart: () => void;
  readonly cancelAudioStall: () => void;
  readonly reportAudioProgress: () => void;
  readonly dispose: () => void;
}

const projectState = (snapshot: ConnectivitySnapshot): ConnectivityState => {
  const node = snapshot.state;
  if (node.path === "offline") {
    return { online: false, epoch: node.value.epoch, reason: node.value.reason };
  }
  return { online: true, epoch: node.value.epoch, reason: "network" };
};

export const createConnectivity = (deps?: ConnectivityDeps): ConnectivityMonitor => {
  const win = deps?.window ?? (typeof window === "undefined" ? undefined : window);
  const nav = deps?.navigator ?? (typeof navigator === "undefined" ? undefined : navigator);
  const schedule = deps?.setTimeout ?? globalThis.setTimeout;
  const cancel = deps?.clearTimeout ?? globalThis.clearTimeout;
  const stallTimeoutMs = deps?.stallTimeoutMs ?? AUDIO_STALL_TIMEOUT_MS;

  let snapshot = initialConnectivitySnapshot(nav?.onLine !== false);
  const stateAtom = Atom.make<ConnectivityState>(projectState(snapshot)).pipe(Atom.keepAlive);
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

  const dispatch = (event: ConnectivityEvent): void => {
    const before = projectState(snapshot);
    const step = transitionConnectivity(snapshot, event);
    if (!step.changed) return;
    snapshot = step.next;
    const after = projectState(snapshot);
    if (
      before.online === after.online &&
      before.epoch === after.epoch &&
      before.reason === after.reason
    ) {
      return;
    }
    registry.set(stateAtom, after);
    for (const listener of listeners) {
      listener(after);
    }
  };

  const onOffline = (): void => {
    clearStallTimer();
    dispatch(ConnectivityEvents.NetworkOffline());
  };

  const onOnline = (): void => {
    clearStallTimer();
    dispatch(ConnectivityEvents.NetworkOnline());
  };

  win?.addEventListener("offline", onOffline);
  win?.addEventListener("online", onOnline);

  const reportAudioError = (): void => {
    clearStallTimer();
    dispatch(ConnectivityEvents.AudioError());
  };

  const reportAudioStallStart = (): void => {
    if (snapshot.state.path !== "online" || stallTimer !== undefined) return;
    dispatch(ConnectivityEvents.AudioStallStarted({ stallTimeoutMs }));
    stallTimer = schedule(() => {
      stallTimer = undefined;
      dispatch(ConnectivityEvents.StallTimedOut());
    }, stallTimeoutMs);
  };

  const cancelAudioStall = (): void => {
    clearStallTimer();
    dispatch(ConnectivityEvents.AudioStallCanceled());
  };

  const reportAudioProgress = (): void => {
    clearStallTimer();
    dispatch(ConnectivityEvents.AudioProgress());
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
    subscribe,
    reportAudioError,
    reportAudioStallStart,
    cancelAudioStall,
    reportAudioProgress,
    dispose,
  };
};

export const connectivity = createConnectivity();
