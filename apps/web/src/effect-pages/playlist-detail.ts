import { Track } from "./schemas.ts";
import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";
import { focusPlaylist } from "../lib/inspector.ts";
import { playQueue } from "../lib/player.ts";
import { DownloadButton } from "./download-button.ts";

const originLabel = {
  manual: "manuel",
  pin: "pin",
  exclusion: "exclusion",
} as const;

const originChip = (mode: string, origin: string): string =>
  mode !== "manual" && origin === "manual"
    ? "règle"
    : originLabel[origin === "pin" ? "pin" : origin === "exclusion" ? "exclusion" : "manual"];

const PlaylistMode = Schema.Literals(["manual", "auto", "hybrid"]);

const playlistSchema = Schema.Struct({
  id: Schema.String,
  ownerId: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  mode: PlaylistMode,
  rule: Schema.NullOr(Schema.String),
  frozen: Schema.Boolean,
  coverId: Schema.NullOr(Schema.String),
  itemCount: Schema.Number,
  durationMs: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  sortHint: Schema.String,
});

const trackSchema = Track;

const playlistItemSchema = Schema.Struct({
  trackId: Schema.String,
  position: Schema.Number,
  origin: Schema.Literals(["manual", "pin", "exclusion"]),
  addedAt: Schema.String,
  addedBy: Schema.NullOr(Schema.String),
  track: Schema.Unknown,
});

const resolveResultSchema = Schema.Struct({
  playlistId: Schema.String,
  mode: PlaylistMode,
  itemCount: Schema.Number,
  durationMs: Schema.Number,
  items: Schema.Array(playlistItemSchema),
});

export const PlaylistDetailProps = Schema.Struct({ playlistId: Schema.String });

const errorText = (error: unknown): string => {
  if (error instanceof SonarApiError) return `${error.code} — ${error.detail}`;
  if (error instanceof ApiFailure) return `${error.code} — ${error.detail}`;
  return "Playlist introuvable";
};

const decodeFailure = (issue: { readonly message: string }): ApiFailure =>
  new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 });

const readFailure = <Value>(
  result: AsyncResult.AsyncResult<Value, ApiFailure>,
): ApiFailure | null => Option.getOrNull(AsyncResult.error(result));

export class GetPlaylist extends Query.Service<GetPlaylist>()("playlistDetail/GetPlaylist", {
  args: { playlistId: Schema.String },
  success: playlistSchema,
  error: ApiFailure,
  staleTime: "0 millis",
}) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    fetchFailure(() => api.playlists.get(playlistId)).pipe(
      Effect.flatMap((payload) =>
        Schema.decodeUnknownEffect(playlistSchema)(payload).pipe(Effect.mapError(decodeFailure)),
      ),
    ),
  );
}

export class ListPlaylistItems extends Query.Service<ListPlaylistItems>()(
  "playlistDetail/ListPlaylistItems",
  {
    args: { playlistId: Schema.String },
    success: Schema.Struct({ items: Schema.Array(playlistItemSchema) }),
    error: ApiFailure,
    staleTime: "0 millis",
  },
) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    fetchFailure(() => api.playlists.items(playlistId, { limit: 200 })).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(Schema.Array(playlistItemSchema))(page.items).pipe(
          Effect.mapError(decodeFailure),
        ),
      ),
      Effect.map((items) => ({ items })),
    ),
  );
}

export const PlaylistDetailMessage = UiSchema.TaggedEnum({
  FocusedPlaylist: { playlist: Schema.NullOr(playlistSchema) },
  ClickedPlay: { index: Schema.Number },
  ClickedResolve: {},
  ClickedFreeze: {},
  ClickedPin: { trackId: Schema.String },
  ClickedExclude: { trackId: Schema.String },
  ClickedRemoveItem: { trackId: Schema.String },
  SucceededResolve: { resolve: resolveResultSchema },
  FailedResolve: { message: Schema.String },
  SucceededFreeze: {},
  FailedFreeze: { message: Schema.String },
  SucceededWriteItems: {},
  FailedWriteItems: { message: Schema.String },
});

export const PlaylistDetailModel = Schema.Struct({
  message: Schema.String,
  resolve: Schema.NullOr(resolveResultSchema),
});

export class ResolvePlaylist extends Command.Service<ResolvePlaylist>()(
  "playlistDetail/ResolvePlaylist",
  {
    args: { playlistId: Schema.String },
    success: PlaylistDetailMessage,
    mode: "switch",
  },
) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    Effect.promise(() => api.playlists.resolve(playlistId)).pipe(
      Effect.match({
        onSuccess: (resolve) =>
          PlaylistDetailMessage.SucceededResolve({
            resolve: {
              playlistId: resolve.playlistId,
              mode: resolve.mode,
              itemCount: resolve.itemCount,
              durationMs: resolve.durationMs,
              items: resolve.items,
            },
          }),
        onFailure: (error) => PlaylistDetailMessage.FailedResolve({ message: errorText(error) }),
      }),
    ),
  );
}

export class FreezePlaylist extends Command.Service<FreezePlaylist>()(
  "playlistDetail/FreezePlaylist",
  {
    args: { playlistId: Schema.String },
    success: PlaylistDetailMessage,
    mode: "switch",
    invalidates: ({ playlistId }) => [
      GetPlaylist.entry({ playlistId }),
      ListPlaylistItems.entry({ playlistId }),
    ],
  },
) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    Effect.promise(() => api.playlists.freeze(playlistId)).pipe(
      Effect.match({
        onSuccess: () => PlaylistDetailMessage.SucceededFreeze(),
        onFailure: (error) => PlaylistDetailMessage.FailedFreeze({ message: errorText(error) }),
      }),
    ),
  );
}

export class MarkPlaylistItem extends Command.Service<MarkPlaylistItem>()(
  "playlistDetail/MarkPlaylistItem",
  {
    args: {
      playlistId: Schema.String,
      trackId: Schema.String,
      origin: Schema.Literals(["pin", "exclusion"]),
    },
    success: PlaylistDetailMessage,
    mode: "queue",
    invalidates: ({ playlistId }) => [
      GetPlaylist.entry({ playlistId }),
      ListPlaylistItems.entry({ playlistId }),
    ],
  },
) {
  static readonly layer = this.toLayer(({ playlistId, trackId, origin }) =>
    Effect.promise(() => api.playlists.addItem(playlistId, { trackId, origin })).pipe(
      Effect.match({
        onSuccess: () => PlaylistDetailMessage.SucceededWriteItems(),
        onFailure: (error) => PlaylistDetailMessage.FailedWriteItems({ message: errorText(error) }),
      }),
    ),
  );
}

export class RemovePlaylistItem extends Command.Service<RemovePlaylistItem>()(
  "playlistDetail/RemovePlaylistItem",
  {
    args: { playlistId: Schema.String, trackId: Schema.String },
    success: PlaylistDetailMessage,
    mode: "queue",
    invalidates: ({ playlistId }) => [
      GetPlaylist.entry({ playlistId }),
      ListPlaylistItems.entry({ playlistId }),
    ],
  },
) {
  static readonly layer = this.toLayer(({ playlistId, trackId }) =>
    Effect.promise(() => api.playlists.removeItem(playlistId, trackId)).pipe(
      Effect.match({
        onSuccess: () => PlaylistDetailMessage.SucceededWriteItems(),
        onFailure: (error) => PlaylistDetailMessage.FailedWriteItems({ message: errorText(error) }),
      }),
    ),
  );
}

export class PlayPlaylist extends Command.Service<PlayPlaylist>()("playlistDetail/PlayPlaylist", {
  args: { tracks: Schema.Array(Schema.Unknown), start: Schema.Number },
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ tracks, start }) =>
    Effect.sync(() => {
      const decoded = Schema.decodeUnknownSync(Schema.Array(trackSchema))(tracks);
      playQueue(decoded, start);
    }),
  );
}

const PlaylistDetailDef = Html.component({
  name: "PlaylistDetailPage",
  restore: false,
  props: PlaylistDetailProps,
  model: PlaylistDetailModel,
  message: PlaylistDetailMessage,
  queries: {
    playlist: {
      query: GetPlaylist,
      args: ({ props }) => ({ playlistId: props.playlistId }),
      onChange: (result) =>
        PlaylistDetailMessage.FocusedPlaylist({
          playlist: AsyncResult.isSuccess(result) ? result.value : null,
        }),
    },
    items: { query: ListPlaylistItems, args: ({ props }) => ({ playlistId: props.playlistId }) },
  },
});

const itemTitle = (item: { readonly track: unknown }): string => {
  const track = item.track;
  if (typeof track === "object" && track !== null && "title" in track) {
    return String(track.title);
  }
  return "";
};

const itemSubtitle = (item: { readonly track: unknown }): string => {
  const track = item.track;
  if (typeof track !== "object" || track === null) return "";
  const artists = "artists" in track ? track.artists : [];
  const albumTitle = "albumTitle" in track ? String(track.albumTitle) : "";
  const names = Array.isArray(artists)
    ? artists.map((artist) =>
        typeof artist === "object" && artist !== null && "name" in artist
          ? String(artist.name)
          : "",
      )
    : [];
  return `${names.join(" · ")} — ${albumTitle}`;
};

const shownItems = ($: {
  readonly model: typeof PlaylistDetailModel.Type;
  readonly queries: {
    readonly items: AsyncResult.AsyncResult<
      { readonly items: ReadonlyArray<{ readonly track: unknown }> },
      unknown
    >;
  };
}) =>
  $.model.resolve === null
    ? AsyncResult.isSuccess($.queries.items)
      ? $.queries.items.value.items
      : []
    : $.model.resolve.items;

const rawTracksOf = (items: ReadonlyArray<{ readonly track: unknown }>): ReadonlyArray<unknown> =>
  items.map((item) => item.track);

const PlaylistDetailPageNoDeps = PlaylistDetailDef.make({
  init: () => ({ message: "", resolve: null }),
  update: {
    FocusedPlaylist: ($, { playlist }) => {
      if (playlist !== null) focusPlaylist(playlist);
      return $.model;
    },
    ClickedPlay: ($, { index }) => {
      const shown = shownItems($);
      if (shown.length === 0) return $.model;
      return $.run(PlayPlaylist.make({ tracks: rawTracksOf(shown), start: index }));
    },
    ClickedResolve: ($) => $.run(ResolvePlaylist.make({ playlistId: $.props.playlistId })),
    ClickedFreeze: ($) => $.run(FreezePlaylist.make({ playlistId: $.props.playlistId })),
    ClickedPin: ($, { trackId }) =>
      $.run(MarkPlaylistItem.make({ playlistId: $.props.playlistId, trackId, origin: "pin" })),
    ClickedExclude: ($, { trackId }) =>
      $.run(
        MarkPlaylistItem.make({ playlistId: $.props.playlistId, trackId, origin: "exclusion" }),
      ),
    ClickedRemoveItem: ($, { trackId }) =>
      $.run(RemovePlaylistItem.make({ playlistId: $.props.playlistId, trackId })),
    SucceededResolve: ($, { resolve }) => $.evolve({ resolve }),
    FailedResolve: ($, { message }) => $.evolve({ message }),
    SucceededFreeze: ($) => $.evolve({ resolve: null }),
    FailedFreeze: ($, { message }) => $.evolve({ message }),
    SucceededWriteItems: ($) => {
      const result = $.queries.playlist;
      if (AsyncResult.isSuccess(result)) focusPlaylist(result.value);
      return $.evolve({ resolve: null });
    },
    FailedWriteItems: ($, { message }) => $.evolve({ message }),
  },
  view: (h, model) => {
    const playlistResult = h.queries.playlist;
    const playlist = AsyncResult.isSuccess(playlistResult) ? playlistResult.value : null;
    if (playlist === null) {
      const failure = readFailure(playlistResult);
      return h.section(
        h.p
          .class(failure === null ? "muted" : "error")
          .children(
            model.message.length > 0
              ? model.message
              : failure === null
                ? "Chargement…"
                : errorText(failure),
          ),
      );
    }
    const items = AsyncResult.isSuccess(h.queries.items) ? h.queries.items.value.items : [];
    const shown = model.resolve === null ? items : model.resolve.items;

    return h.section(
      h.p.class("sub").children(h.a.attr("href", "/playlists").children("← Playlists")),
      h.h1(playlist.name),
      h.p.class("sub").children(
        h.span
          .class("chip")
          .attr("data-kind", playlist.mode === "manual" ? "gen" : "ctx")
          .children(playlist.mode),
        ` ${playlist.itemCount} pistes · ${Math.round(playlist.durationMs / 1000)}s`,
        playlist.frozen && [" · ", h.strong("gelée")],
      ),
      playlist.rule !== null && h.p.class("mono", "muted").children(playlist.rule),
      h.div.class("actions").children(
        h.button
          .attr("type", "button")
          .class("primary")
          .disabled(items.length === 0)
          .on("click", PlaylistDetailMessage.ClickedPlay({ index: 0 }))
          .children("Lire"),
        h.button
          .attr("type", "button")
          .class("link")
          .on("click", PlaylistDetailMessage.ClickedResolve())
          .children("Aperçu résolution"),
        h.button
          .attr("type", "button")
          .class("link")
          .disabled(playlist.frozen)
          .on("click", PlaylistDetailMessage.ClickedFreeze())
          .children("Geler"),
      ),
      model.resolve !== null &&
        h.p
          .class("sub")
          .children(
            `Résolution : ${model.resolve.itemCount} pistes · ${Math.round(model.resolve.durationMs / 1000)}s · aperçu non enregistré.`,
          ),
      model.message.length > 0 && h.p.class("error").children(model.message),
      h.div.class("panel").children(
        shown.length === 0 && h.p.class("muted").children("Playlist vide."),
        shown.map((item, position) =>
          h.div.class("row").children(
            h.button
              .attr("type", "button")
              .class("play")
              .attr("aria-label", `Lire ${itemTitle(item)}`)
              .on("click", PlaylistDetailMessage.ClickedPlay({ index: position }))
              .children("▶"),
            h.div.class("title").children(h.span(itemTitle(item)), h.small(itemSubtitle(item))),
            h.span.class("chip").children(originChip(playlist.mode, item.origin)),
            DownloadButton(h, { key: item.trackId, props: { track: item.track } }),
            playlist.mode !== "manual" &&
              model.resolve === null &&
              h.button
                .attr("type", "button")
                .class("link")
                .on("click", PlaylistDetailMessage.ClickedPin({ trackId: item.trackId }))
                .children("Pin"),
            playlist.mode !== "manual" &&
              model.resolve === null &&
              h.button
                .attr("type", "button")
                .class("link")
                .on("click", PlaylistDetailMessage.ClickedExclude({ trackId: item.trackId }))
                .children("Excl."),
            model.resolve === null &&
              h.button
                .attr("type", "button")
                .class("link")
                .on("click", PlaylistDetailMessage.ClickedRemoveItem({ trackId: item.trackId }))
                .children("Retirer"),
          ),
        ),
      ),
    );
  },
});

export const PlaylistDetailPage = PlaylistDetailPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      GetPlaylist.layer,
      ListPlaylistItems.layer,
      ResolvePlaylist.layer,
      FreezePlaylist.layer,
      MarkPlaylistItem.layer,
      RemovePlaylistItem.layer,
      PlayPlaylist.layer,
    ),
  ),
);
