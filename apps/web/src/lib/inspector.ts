import { createSignal } from "solid-js";
import type { Playlist } from "@sonar/api-client";

const [playlist, setPlaylist] = createSignal<Playlist | null>(null);

export const inspector = { playlist };

export const focusPlaylist = (value: Playlist | null): void => {
  setPlaylist(value);
};
