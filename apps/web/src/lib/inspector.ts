import { Command, Component } from "@effect/ui";
import type { Playlist } from "@sonar/api-client";
import { Effect, Schema } from "effect";
import { Playlist as PlaylistSchema } from "../effect-pages/schemas.ts";
import { makeState } from "./state.ts";

const state = makeState<Playlist | null>(null);

export const inspector = { playlist: state.get, changes: state.changes() };
export const focusPlaylist = state.set;

export const FocusPlaylist = Command.make(
  "FocusPlaylist",
  { args: { playlist: Schema.NullOr(PlaylistSchema) } },
  ({ playlist }) =>
    Effect.sync(() => {
      focusPlaylist(playlist);
      return Component.noop;
    }),
);
