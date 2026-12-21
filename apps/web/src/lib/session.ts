import type { User } from "@sonar/api-client";
import { syncAccountAppearance } from "./account-appearance.ts";
import { api } from "./client.ts";
import {
  lockOfflinePlayback,
  onOfflinePlaybackLocked,
  unlockOfflinePlayback,
} from "./offline-access.ts";
import { refreshOffers, resetHandoff } from "./handoff.ts";
import { stopForSignOut } from "./player.ts";
import { syncPluginUi } from "./plugin-ui.ts";
import { preload } from "./preload.ts";
import { stopRoomPlayback } from "./room-playback.ts";
import { makeState } from "./state.ts";
import { syncPluginThemes } from "./theme.ts";

type SessionState = {
  readonly user: User | null;
  readonly ready: boolean;
  readonly version: number;
};

const state = makeState<SessionState>({ user: null, ready: false, version: 0 });
const authChanges =
  typeof window === "undefined" || typeof BroadcastChannel === "undefined"
    ? undefined
    : new BroadcastChannel("sonar-auth-changes");

export const session = {
  state: state.get,
  changes: state.changes(),
  isCurrent: (scope: { readonly userId: string; readonly version: number }) => {
    const current = state.get();
    return current.user?.id === scope.userId && current.version === scope.version;
  },
};

onOfflinePlaybackLocked(stopForSignOut);

const syncPluginsFromServer = async (): Promise<void> => {
  await syncAccountAppearance();
  try {
    const list = await api.plugins.list();
    syncPluginThemes(list.items);
    syncPluginUi(list.items);
  } catch {
    // Ignore when offline or unauthenticated
  }
};

const setUser = (user: User | null): void => {
  state.set({ user, ready: true, version: state.get().version + 1 });
  if (user !== null) {
    void syncPluginsFromServer();
    void refreshOffers();
  } else {
    syncPluginUi([]);
  }
};

const publishAuthChange = (user: User | null): void => {
  setUser(user);
  authChanges?.postMessage(null);
};

let bootstrap: Promise<void> | null = null;

const refreshAfterAuthChange = async (): Promise<void> => {
  setUser(null);
  stopForSignOut();
  await preload.clear();
  resetHandoff();
  const invalidatedVersion = state.get().version;
  try {
    const me = await api.auth.me();
    if (state.get().version === invalidatedVersion) setUser(me.user);
  } catch {
    return;
  }
};

authChanges?.addEventListener("message", () => {
  void refreshAfterAuthChange();
});

export const bootstrapSession = (): Promise<void> => {
  bootstrap ??= loadSession();
  return bootstrap;
};

const loadSession = async (): Promise<void> => {
  try {
    const status = await api.auth.status();
    if (!status.authenticated) {
      await preload.clear();
      if (!state.get().ready) setUser(null);
      return;
    }
    const me = await api.auth.me();
    if (!state.get().ready) setUser(me.user);
  } catch {
    if (!state.get().ready) setUser(null);
  }
};

export const signIn = async (input: { username: string; password: string }): Promise<void> => {
  const me = await api.auth.login(input);
  if (state.get().user?.id !== me.user.id) {
    stopRoomPlayback();
    await preload.clear();
  }
  unlockOfflinePlayback(me.user.id);
  publishAuthChange(me.user);
};

export const signUp = async (input: {
  username: string;
  password: string;
  displayName?: string;
}): Promise<void> => {
  const me = await api.auth.setup(input);
  publishAuthChange(me.user);
};

export const resetSession = (): void => {
  bootstrap = null;
  state.set({ user: null, ready: false, version: 0 });
  syncPluginUi([]);
};

export const notifyAuthBroadcast = (): Promise<void> => refreshAfterAuthChange();

export const signOut = async (): Promise<void> => {
  const user = state.get().user;
  await api.auth.logout();
  if (user !== null) lockOfflinePlayback(user.id);
  stopRoomPlayback();
  stopForSignOut();
  await preload.clear();
  resetHandoff();
  publishAuthChange(null);
};
