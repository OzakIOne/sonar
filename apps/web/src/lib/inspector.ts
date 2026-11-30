import type { Playlist } from "@sonar/api-client";
import { makeState } from "./state.ts";

const state = makeState<Playlist | null>(null);

export const inspector = { playlist: state.get, changes: state.changes() };
export const focusPlaylist = state.set;
