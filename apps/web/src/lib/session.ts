import type { User } from "@sonar/api-client";
import { clearActiveRoom } from "./active-room.ts";
import { api } from "./client.ts";
import {
  lockOfflinePlayback,
  onOfflinePlaybackLocked,
  unlockOfflinePlayback,
} from "./offline-access.ts";
import { resetHandoff } from "./handoff.ts";
import { stopForSignOut } from "./player.ts";
import { stopRoomPlayback } from "./room-playback.ts";
import { makeState } from "./state.ts";

type SessionState = { readonly user: User | null; readonly ready: boolean };

const state = makeState<SessionState>({ user: null, ready: false });

export const session = { changes: state.changes() };

onOfflinePlaybackLocked(stopForSignOut);

const setUser = (user: User | null): void => state.set({ user, ready: true });

let bootstrap: Promise<void> | null = null;

export const bootstrapSession = (): Promise<void> => {
  bootstrap ??= loadSession();
  return bootstrap;
};

const loadSession = async (): Promise<void> => {
  try {
    const status = await api.auth.status();
    if (!status.authenticated) {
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
    clearActiveRoom();
  }
  unlockOfflinePlayback(me.user.id);
  setUser(me.user);
};

export const signUp = async (input: {
  username: string;
  password: string;
  displayName?: string;
}): Promise<void> => {
  const me = await api.auth.setup(input);
  setUser(me.user);
};

export const signOut = async (): Promise<void> => {
  const user = state.get().user;
  await api.auth.logout();
  if (user !== null) lockOfflinePlayback(user.id);
  stopRoomPlayback();
  clearActiveRoom();
  stopForSignOut();
  resetHandoff();
  setUser(null);
};
