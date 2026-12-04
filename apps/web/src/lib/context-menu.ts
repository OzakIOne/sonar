import { Command, Component } from "@effect/ui";
import { Effect, Schema } from "effect";
import { CompactTrackSchema } from "./compact-track.ts";
import { makeState } from "./state.ts";

export const ContextMenuTrackTarget = Schema.Struct({
  kind: Schema.Literal("track"),
  track: CompactTrackSchema,
  artistId: Schema.NullOr(Schema.String),
});

export const ContextMenuAlbumTarget = Schema.Struct({
  kind: Schema.Literal("album"),
  albumId: Schema.String,
  title: Schema.String,
});

export const ContextMenuTarget = Schema.Union([ContextMenuTrackTarget, ContextMenuAlbumTarget]);
export type ContextMenuTarget = typeof ContextMenuTarget.Type;

export const ContextMenuRequest = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  target: ContextMenuTarget,
});
export type ContextMenuRequest = typeof ContextMenuRequest.Type;

const state = makeState<ContextMenuRequest | null>(null);

export const contextMenu = { current: state.get, changes: state.changes() };
export const openContextMenu = (request: ContextMenuRequest): void => state.set(request);
export const closeContextMenu = (): void => state.set(null);

export const OpenContextMenu = Command.make(
  "OpenContextMenu",
  { args: ContextMenuRequest },
  (request) =>
    Effect.sync(() => {
      openContextMenu(request);
      return Component.noop;
    }),
);
