import { createSignal } from "solid-js";
import type { User } from "@sonar/api-client";
import { api } from "./client.ts";

const [user, setUser] = createSignal<User | null>(null);
const [ready, setReady] = createSignal(false);

export const session = { user, ready };

let bootstrap: Promise<void> | null = null;

export const bootstrapSession = (): Promise<void> => {
  bootstrap ??= loadSession();
  return bootstrap;
};

const loadSession = async (): Promise<void> => {
  try {
    const me = await api.auth.me();
    setUser(me.user);
  } catch {
    setUser(null);
  } finally {
    setReady(true);
  }
};

export const signIn = async (input: { username: string; password: string }): Promise<void> => {
  const me = await api.auth.login(input);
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
  await api.auth.logout();
  setUser(null);
};
