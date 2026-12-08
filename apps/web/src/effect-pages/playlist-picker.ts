import { Command, Component, Query, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { matchesSearchText } from "../lib/text-filter.ts";
import { ShowToast, ToastTone } from "../lib/toast.ts";
import { ListPlaylists } from "./playlists.ts";
import { ApiFailure, fetchFailure, RecentPlaylists } from "./queries.ts";
import { Playlist } from "./schemas.ts";

const t = createTranslator("fr");

class PickerPlaylists extends Query.Service<PickerPlaylists>()("playlistPicker/Playlists", {
  args: {},
  success: Schema.Struct({ items: Schema.Array(Playlist) }),
  error: ApiFailure,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.playlists.list({ limit: 50, sort: "-updatedAt" })).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(Schema.Array(Playlist))(page.items).pipe(
          Effect.mapError(
            (issue) =>
              new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 }),
          ),
        ),
      ),
      Effect.map((items) => ({ items })),
    ),
  );
}

export const PlaylistPickerMessage = UiSchema.TaggedEnum({
  PickedPlaylist: { playlistId: Schema.String },
  UpdatedFilter: { filter: Schema.String },
  UpdatedNewPlaylistName: { name: Schema.String },
  SubmittedNewPlaylist: {},
  RequestedClose: {},
  CompletedAction: { message: Schema.String, tone: ToastTone },
  CreatedPlaylist: { playlistId: Schema.String, name: Schema.String },
});

const PlaylistPickerEvents = UiSchema.TaggedEnum({ Closed: {} });

const playlistsChanged = () => [
  PickerPlaylists.entry({}),
  RecentPlaylists.entry({}),
  ListPlaylists.entry({}),
];

const PlaylistItemOrigin = Schema.Literals(["manual", "pin"]);

export class AddToPlaylist extends Command.Service<AddToPlaylist>()(
  "playlistPicker/AddToPlaylist",
  {
    args: {
      playlistId: Schema.String,
      name: Schema.String,
      trackId: Schema.String,
      trackIds: Schema.optional(Schema.Array(Schema.String)),
      origin: PlaylistItemOrigin,
    },
    success: PlaylistPickerMessage,
    invalidates: playlistsChanged,
  },
) {
  static readonly layer = this.toLayer(({ playlistId, name, trackId, trackIds, origin }) => {
    const ids = trackIds !== undefined && trackIds.length > 0 ? trackIds : [trackId];
    return Effect.forEach(
      ids,
      (id) =>
        Effect.tryPromise({
          try: () => api.playlists.addItem(playlistId, { trackId: id, origin }),
          catch: (cause) => cause,
        }),
      { discard: true },
    ).pipe(
      Effect.match({
        onSuccess: () =>
          PlaylistPickerMessage.CompletedAction({
            message: t("track.toast.addedTo", { name }),
            tone: "success",
          }),
        onFailure: () =>
          PlaylistPickerMessage.CompletedAction({
            message: t("track.toast.addFailed", { name }),
            tone: "danger",
          }),
      }),
    );
  });
}

export class CreatePlaylistWith extends Command.Service<CreatePlaylistWith>()(
  "playlistPicker/CreatePlaylistWith",
  {
    args: {
      name: Schema.String,
      trackId: Schema.String,
      trackIds: Schema.optional(Schema.Array(Schema.String)),
    },
    success: PlaylistPickerMessage,
    invalidates: playlistsChanged,
  },
) {
  static readonly layer = this.toLayer(({ name, trackId, trackIds }) => {
    const ids = trackIds !== undefined && trackIds.length > 0 ? trackIds : [trackId];
    return Effect.tryPromise({
      try: () =>
        api.playlists.create({
          name,
          mode: "manual",
          items: ids.map((id) => ({ trackId: id, origin: "manual" })),
        }),
      catch: (cause) => cause,
    }).pipe(
      Effect.match({
        onSuccess: (playlist) =>
          PlaylistPickerMessage.CreatedPlaylist({ playlistId: playlist.id, name: playlist.name }),
        onFailure: () =>
          PlaylistPickerMessage.CompletedAction({
            message: t("track.toast.addFailed", { name }),
            tone: "danger",
          }),
      }),
    );
  });
}

export const PlaylistPicker = Html.component({
  name: "PlaylistPicker",
  props: Schema.Struct({
    trackId: Schema.String,
    trackIds: Schema.optional(Schema.Array(Schema.String)),
    title: Schema.String,
    open: Schema.Boolean,
  }),
  model: Schema.Struct({ newPlaylistName: Schema.String, filter: Schema.String }),
  message: PlaylistPickerMessage,
  events: PlaylistPickerEvents,
  restore: () => ({ newPlaylistName: "", filter: "" }),
  queries: {
    playlists: { query: PickerPlaylists, args: ({ props }) => (props.open ? {} : undefined) },
  },
})
  .make({
    init: () => ({ newPlaylistName: "", filter: "" }),
    update: {
      PickedPlaylist: ($, { playlistId }) => {
        const closed = $.evolve({ newPlaylistName: "", filter: "" }).emit(
          PlaylistPickerEvents.Closed(),
        );
        const ids = $.props.trackIds;
        if ($.props.trackId === "" && (ids === undefined || ids.length === 0)) return closed;
        const playlists = AsyncResult.isSuccess($.queries.playlists)
          ? $.queries.playlists.value.items
          : [];
        const playlist = playlists.find((candidate) => candidate.id === playlistId);
        const origin =
          playlist !== undefined && playlist.mode !== "manual" && playlist.rule !== null
            ? "pin"
            : "manual";
        return closed.run(
          AddToPlaylist.make({
            playlistId,
            name: playlist?.name ?? "",
            trackId: $.props.trackId,
            ...(ids !== undefined && ids.length > 0 ? { trackIds: ids } : {}),
            origin,
          }),
        );
      },
      UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
      UpdatedNewPlaylistName: ($, { name }) => $.evolve({ newPlaylistName: name }),
      SubmittedNewPlaylist: ($) => {
        const closed = $.evolve({ newPlaylistName: "", filter: "" }).emit(
          PlaylistPickerEvents.Closed(),
        );
        const ids = $.props.trackIds;
        if ($.props.trackId === "" && (ids === undefined || ids.length === 0)) return closed;
        const trimmed = $.model.newPlaylistName.trim();
        const name = trimmed.length > 0 ? trimmed : t("track.menu.newPlaylist");
        return closed.run(
          CreatePlaylistWith.make({
            name,
            trackId: $.props.trackId,
            ...(ids !== undefined && ids.length > 0 ? { trackIds: ids } : {}),
          }),
        );
      },
      RequestedClose: ($) =>
        $.evolve({ newPlaylistName: "", filter: "" }).emit(PlaylistPickerEvents.Closed()),
      CompletedAction: ($, { message, tone }) => $.run(ShowToast.make({ message, tone })),
      CreatedPlaylist: ($, { playlistId, name }) =>
        $.run(ShowToast.make({ message: t("track.toast.created", { name }), tone: "success" })).run(
          Router.push(AppRoute, AppRoute.Playlist({ params: { playlistId } })).pipe(Command.asNoop),
        ),
    },
    view: (h, model) => {
      const playlists = AsyncResult.isSuccess(h.queries.playlists)
        ? h.queries.playlists.value.items.filter((playlist) => !playlist.frozen)
        : [];
      const filtered = playlists.filter((playlist) =>
        matchesSearchText(playlist.name, model.filter),
      );
      return Dialog(h, {
        key: "playlist-picker",
        props: { open: h.props.open },
        onEmit: {
          RequestedOpen: () => undefined,
          RequestedClose: () => PlaylistPickerMessage.RequestedClose(),
          Settled: () => undefined,
        },
        view: (dialog) =>
          h.div.class("confirm-dialog-host").children(
            dialog.portal(h.div.class("confirm-dialog"))?.children(
              dialog.backdrop(h.div.class("confirm-dialog-backdrop")),
              dialog.viewport(h.div.class("confirm-dialog-viewport")).children(
                dialog.popup(h.div.class("confirm-dialog-popup")).children(
                  dialog
                    .title(h.h2.class("confirm-dialog-title"))
                    .children(t("track.menu.addToPlaylist")),
                  h.props.title.length > 0 &&
                    dialog
                      .description(h.p.class("confirm-dialog-description"))
                      .children(h.props.title),
                  playlists.length > 0 &&
                    h.input
                      .class("input")
                      .attrs({
                        type: "search",
                        placeholder: t("track.menu.filterPlaylists"),
                        "aria-label": t("track.menu.filterPlaylists"),
                      })
                      .value(model.filter)
                      .on("input", ({ value }) =>
                        PlaylistPickerMessage.UpdatedFilter({ filter: value }),
                      ),
                  playlists.length > 0 &&
                    h.div.class("playlist-picker-list").children(
                      filtered.length === 0
                        ? h.p.class("muted small").children(t("track.menu.noPlaylistMatch"))
                        : filtered.map((playlist) =>
                            h.button
                              .key(playlist.id)
                              .attr("type", "button")
                              .class("row", "row-button")
                              .on(
                                "click",
                                PlaylistPickerMessage.PickedPlaylist({ playlistId: playlist.id }),
                              )
                              .children(playlist.name),
                          ),
                    ),
                  h.form
                    .class("inline-form")
                    .on("submit", PlaylistPickerMessage.SubmittedNewPlaylist())
                    .children(
                      h.input
                        .class("input")
                        .attr("placeholder", t("track.menu.newPlaylist"))
                        .attr("aria-label", t("track.menu.newPlaylist"))
                        .value(model.newPlaylistName)
                        .on("input", ({ value }) =>
                          PlaylistPickerMessage.UpdatedNewPlaylistName({ name: value }),
                        ),
                      h.button
                        .attr("type", "submit")
                        .class("btn", "btn-primary", "btn-sm")
                        .children(t("track.menu.newPlaylist")),
                    ),
                  h.div
                    .class("confirm-dialog-actions")
                    .children(
                      dialog
                        .close(h.button.attr("type", "button").class("btn", "btn-secondary"))
                        .children(t("ui.confirm.cancel")),
                    ),
                ),
              ),
            ),
          ),
      });
    },
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(PickerPlaylists.layer, AddToPlaylist.layer, CreatePlaylistWith.layer),
    ),
  );
