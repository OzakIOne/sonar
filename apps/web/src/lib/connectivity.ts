import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  AUDIO_STALL_TIMEOUT_MS,
  ConnectivityEvents,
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
  const node = snapshot.state;
  if (node.path === "offline") {
    return { online: false, epoch: node.value.epoch, reason: node.value.reason };
  }
  return { online: true, epoch: node.value.epoch, reason: "network" };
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
    host.send(ConnectivityEvents.NetworkOffline());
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
    host.send(ConnectivityEvents.NetworkOffline());
  };

  const onOnline = (): void => {
    host.send(ConnectivityEvents.NetworkOnline());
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
      host.send(ConnectivityEvents.AudioError());
    },
    reportAudioStallStart: () => {
      host.send(ConnectivityEvents.AudioStallStarted({ stallTimeoutMs }));
    },
    cancelAudioStall: () => {
      host.send(ConnectivityEvents.AudioStallCanceled());
    },
    reportAudioProgress: () => {
      host.send(ConnectivityEvents.AudioProgress());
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
