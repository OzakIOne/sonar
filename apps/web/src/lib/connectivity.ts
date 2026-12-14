import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  AUDIO_STALL_TIMEOUT_MS,
  startConnectivityMachine,
  type ConnectivityReason,
  type ConnectivitySnapshot,
} from "./connectivity-machine.ts";
import { startBrowserMachine } from "./machine-runtime.ts";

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
  if (snapshot._tag === "offline") {
    return { online: false, epoch: snapshot.epoch, reason: snapshot.reason };
  }
  return { online: true, epoch: snapshot.epoch, reason: "network" };
};

const sameState = (a: ConnectivityState, b: ConnectivityState): boolean =>
  a.online === b.online && a.epoch === b.epoch && a.reason === b.reason;

export const createConnectivity = (deps?: ConnectivityDeps): ConnectivityMonitor => {
  const win = deps?.window ?? (typeof window === "undefined" ? undefined : window);
  const nav = deps?.navigator ?? (typeof navigator === "undefined" ? undefined : navigator);
  const stallTimeoutMs = deps?.stallTimeoutMs ?? AUDIO_STALL_TIMEOUT_MS;

  const host = startBrowserMachine(startConnectivityMachine(), {
    ...(deps?.setTimeout === undefined ? {} : { setTimeout: deps.setTimeout }),
    ...(deps?.clearTimeout === undefined ? {} : { clearTimeout: deps.clearTimeout }),
  });

  if (nav?.onLine === false) {
    host.send.NetworkOffline();
  }

  const stateAtom = Atom.make<ConnectivityState>(projectState(host.state())).pipe(Atom.keepAlive);
  const registry = AtomRegistry.make();
  registry.mount(stateAtom);

  const listeners = new Set<(state: ConnectivityState) => void>();

  const syncState = (): ConnectivityState => {
    const next = projectState(host.state());
    const prev = registry.get(stateAtom);
    if (!sameState(prev, next)) {
      registry.set(stateAtom, next);
      for (const listener of listeners) {
        listener(next);
      }
    }
    return next;
  };

  const unsubHost = host.subscribe(() => {
    syncState();
  });

  const onOffline = (): void => {
    host.send.NetworkOffline();
  };

  const onOnline = (): void => {
    host.send.NetworkOnline();
  };

  win?.addEventListener("offline", onOffline);
  win?.addEventListener("online", onOnline);

  return {
    online: () => syncState().online,
    epoch: () => syncState().epoch,
    state: () => syncState(),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reportAudioError: () => {
      host.send.AudioError();
    },
    reportAudioStallStart: () => {
      host.send.AudioStallStarted({ stallTimeoutMs });
    },
    cancelAudioStall: () => {
      host.send.AudioStallCanceled();
    },
    reportAudioProgress: () => {
      host.send.AudioProgress();
    },
    dispose: () => {
      unsubHost();
      win?.removeEventListener("offline", onOffline);
      win?.removeEventListener("online", onOnline);
      listeners.clear();
      host.dispose();
    },
  };
};

export const connectivity = createConnectivity();
