import { Command, Component, Head, Query, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Menu } from "@effect/ui-kit";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Random, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration, formatTotalDuration } from "../lib/format.ts";
import { FocusPlaylist } from "../lib/inspector.ts";
import { player, playQueue, toggleShuffle } from "../lib/player.ts";
import { ShowToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { CoverArt } from "./cover-art.ts";
import { DownloadButton } from "./download-button.ts";
import { LoadError } from "./page-kit.ts";
import { ListPlaylists } from "./playlists.ts";
import { ApiFailure, fetchFailure, RecentPlaylists } from "./queries.ts";
import { Playlist, Track } from "./schemas.ts";

const t = createTranslator("fr");

const playlistItemSchema = Schema.Struct({
  trackId: Schema.String,
  position: Schema.Number,
  origin: Schema.Literals(["manual", "pin", "exclusion"]),
  addedAt: Schema.String,
  addedBy: Schema.NullOr(Schema.String),
  track: Track,
});

type PlaylistItem = typeof playlistItemSchema.Type;
type PlaylistRecord = typeof Playlist.Type;

export const PlaylistDetailProps = Schema.Struct({ playlistId: Schema.String });

const decodeFailure = (issue: { readonly message: string }): ApiFailure =>
  new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 });

const codeOf = (error: unknown): string =>
  error instanceof SonarApiError ? error.code : "unexpected";

const failureMessage = (code: string): string => {
  if (code === "conflicting_item") return t("playlist.error.conflict");
  if (code === "invalid_playlist_mode") return t("playlist.error.mode");
  if (code === "invalid_query") return t("playlist.error.rule");
  return t("playlist.error.generic");
};

export class GetPlaylist extends Query.Service<GetPlaylist>()("playlistDetail/GetPlaylist", {
  args: { playlistId: Schema.String },
  success: Playlist,
  error: ApiFailure,
  staleTime: "0 millis",
}) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    fetchFailure(() => api.playlists.get(playlistId)).pipe(
      Effect.flatMap((payload) =>
        Schema.decodeUnknownEffect(Playlist)(payload).pipe(Effect.mapError(decodeFailure)),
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

const ConfirmKind = Schema.Literals(["freeze", "delete"]);

export const PlaylistDetailMessage = UiSchema.TaggedEnum({
  FocusedPlaylist: { playlist: Schema.NullOr(Playlist) },
  ClickedPlay: { index: Schema.Number },
  ClickedShuffle: {},
  RequestedOpenMenu: {},
  RequestedCloseMenu: {},
  PickedMenu: { value: Schema.String },
  ClickedFreeze: {},
  ClickedDelete: {},
  CancelledConfirm: {},
  ConfirmedFreeze: {},
  ConfirmedDelete: {},
  ClickedPin: { trackId: Schema.String },
  ClickedExclude: { trackId: Schema.String },
  ClickedRemoveItem: { trackId: Schema.String },
  SucceededFreeze: {},
  SucceededDelete: {},
  SucceededWriteItems: {},
  ClickedRetryItems: {},
  FailedAction: { code: Schema.String },
});

export const PlaylistDetailModel = Schema.Struct({
  menuOpen: Schema.Boolean,
  confirm: Schema.NullOr(ConfirmKind),
  busy: Schema.Boolean,
});

const playlistEntries = (playlistId: string) => [
  GetPlaylist.entry({ playlistId }),
  ListPlaylistItems.entry({ playlistId }),
  ListPlaylists.entry({}),
  RecentPlaylists.entry({}),
];

const toMessage =
  (success: typeof PlaylistDetailMessage.Type) =>
  <Value, Failure>(effect: Effect.Effect<Value, Failure>) =>
    effect.pipe(
      Effect.match({
        onSuccess: () => success,
        onFailure: (error) => PlaylistDetailMessage.FailedAction({ code: codeOf(error) }),
      }),
    );

export class FreezePlaylist extends Command.Service<FreezePlaylist>()(
  "playlistDetail/FreezePlaylist",
  {
    args: { playlistId: Schema.String },
    success: PlaylistDetailMessage,
    mode: "switch",
    invalidates: ({ playlistId }) => playlistEntries(playlistId),
  },
) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    Effect.tryPromise(() => api.playlists.freeze(playlistId)).pipe(
      toMessage(PlaylistDetailMessage.SucceededFreeze()),
    ),
  );
}

export class DeletePlaylist extends Command.Service<DeletePlaylist>()(
  "playlistDetail/DeletePlaylist",
  {
    args: { playlistId: Schema.String },
    success: PlaylistDetailMessage,
    mode: "switch",
    invalidates: () => [ListPlaylists.entry({}), RecentPlaylists.entry({})],
  },
) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    Effect.tryPromise(() => api.playlists.remove(playlistId)).pipe(
      toMessage(PlaylistDetailMessage.SucceededDelete()),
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
    invalidates: ({ playlistId }) => playlistEntries(playlistId),
  },
) {
  static readonly layer = this.toLayer(({ playlistId, trackId, origin }) =>
    Effect.tryPromise(() => api.playlists.addItem(playlistId, { trackId, origin })).pipe(
      toMessage(PlaylistDetailMessage.SucceededWriteItems()),
    ),
  );
}

export class RemovePlaylistItem extends Command.Service<RemovePlaylistItem>()(
  "playlistDetail/RemovePlaylistItem",
  {
    args: { playlistId: Schema.String, trackId: Schema.String },
    success: PlaylistDetailMessage,
    mode: "queue",
    invalidates: ({ playlistId }) => playlistEntries(playlistId),
  },
) {
  static readonly layer = this.toLayer(({ playlistId, trackId }) =>
    Effect.tryPromise(() => api.playlists.removeItem(playlistId, trackId)).pipe(
      toMessage(PlaylistDetailMessage.SucceededWriteItems()),
    ),
  );
}

export class RetryPlaylistItems extends Command.Service<RetryPlaylistItems>()(
  "playlistDetail/RetryPlaylistItems",
  {
    args: { playlistId: Schema.String },
    invalidates: ({ playlistId }) => [ListPlaylistItems.entry({ playlistId })],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export class PlayPlaylist extends Command.Service<PlayPlaylist>()("playlistDetail/PlayPlaylist", {
  args: { tracks: Schema.Array(Track), start: Schema.Number, shuffle: Schema.Boolean },
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ tracks, start, shuffle }) =>
    Effect.gen(function* () {
      if (!shuffle) return playQueue(tracks, start);
      if (!player.shuffle()) toggleShuffle();
      const first = yield* Random.nextIntBetween(0, tracks.length, { halfOpen: true });
      return playQueue(tracks, first);
    }),
  );
}

const PlaylistDetailDef = Html.component({
  name: "PlaylistDetailPage",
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

const visibleItems = (
  result: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<PlaylistItem> }, unknown>,
): ReadonlyArray<PlaylistItem> =>
  AsyncResult.isSuccess(result)
    ? result.value.items.filter((item) => item.origin !== "exclusion")
    : [];

const usesRule = (playlist: PlaylistRecord): boolean => playlist.mode !== "manual";

const metaLine = (playlist: PlaylistRecord): string =>
  [
    playlist.itemCount === 0
      ? t("playlist.list.empty")
      : countLabel({ count: playlist.itemCount, noun: "tracks" }),
    playlist.itemCount === 0 ? null : formatTotalDuration(playlist.durationMs / 1000),
    t(`playlist.modeLower.${playlist.mode}`),
    playlist.frozen ? t("playlist.detail.frozen") : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

const artistsOf = (item: PlaylistItem): string =>
  item.track.artists.map((artist) => artist.name).join(", ");

const playlistFromQueries = ($: {
  readonly queries: { readonly playlist: AsyncResult.AsyncResult<PlaylistRecord, ApiFailure> };
}): PlaylistRecord | null =>
  AsyncResult.isSuccess($.queries.playlist) ? $.queries.playlist.value : null;

const PlaylistDetailPageNoDeps = PlaylistDetailDef.make({
  init: () => ({ menuOpen: false, confirm: null, busy: false }),
  update: {
    FocusedPlaylist: ($, { playlist }) =>
      playlist === null ? $.model : $.run(FocusPlaylist.make({ playlist })),
    ClickedPlay: ($, { index }) => {
      const tracks = visibleItems($.queries.items).map((item) => item.track);
      if (tracks.length === 0) return $.model;
      return $.run(PlayPlaylist.make({ tracks, start: index, shuffle: false }));
    },
    ClickedShuffle: ($) => {
      const tracks = visibleItems($.queries.items).map((item) => item.track);
      if (tracks.length === 0) return $.model;
      return $.run(PlayPlaylist.make({ tracks, start: 0, shuffle: true }));
    },
    RequestedOpenMenu: ($) => $.evolve({ menuOpen: true }),
    RequestedCloseMenu: ($) => $.evolve({ menuOpen: false }),
    PickedMenu: ($, { value }) => {
      if (value === "freeze") return $.evolve({ menuOpen: false, confirm: "freeze" });
      if (value === "delete") return $.evolve({ menuOpen: false, confirm: "delete" });
      return $.evolve({ menuOpen: false });
    },
    ClickedFreeze: ($) => $.evolve({ confirm: "freeze" }),
    ClickedDelete: ($) => $.evolve({ confirm: "delete" }),
    CancelledConfirm: ($) => ($.model.busy ? $.model : $.evolve({ confirm: null })),
    ConfirmedFreeze: ($) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(FreezePlaylist.make({ playlistId: $.props.playlistId })),
    ConfirmedDelete: ($) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(DeletePlaylist.make({ playlistId: $.props.playlistId })),
    ClickedPin: ($, { trackId }) =>
      $.run(MarkPlaylistItem.make({ playlistId: $.props.playlistId, trackId, origin: "pin" })),
    ClickedExclude: ($, { trackId }) =>
      $.run(
        MarkPlaylistItem.make({ playlistId: $.props.playlistId, trackId, origin: "exclusion" }),
      ),
    ClickedRemoveItem: ($, { trackId }) =>
      $.run(RemovePlaylistItem.make({ playlistId: $.props.playlistId, trackId })),
    SucceededFreeze: ($) =>
      $.evolve({ busy: false, confirm: null }).run(
        ShowToast.make({ message: t("playlist.freeze.done"), tone: "success" }),
      ),
    SucceededDelete: ($) =>
      $.evolve({ busy: false, confirm: null }).run(
        ShowToast.make({ message: t("playlist.delete.done"), tone: "success" }),
        Router.push(AppRoute, AppRoute.Playlists()).pipe(Command.asNoop),
      ),
    SucceededWriteItems: ($) => {
      const playlist = playlistFromQueries($);
      return playlist === null ? $.model : $.run(FocusPlaylist.make({ playlist }));
    },
    ClickedRetryItems: ($) => $.run(RetryPlaylistItems.make({ playlistId: $.props.playlistId })),
    FailedAction: ($, { code }) =>
      $.evolve({ busy: false, confirm: null }).run(
        ShowToast.make({ message: failureMessage(code), tone: "danger" }),
      ),
  },
  head: ({ queries }) =>
    AsyncResult.isSuccess(queries.playlist)
      ? [Head.title(`${queries.playlist.value.name} · sonar`)]
      : [],
  view: (h, model) => {
    const playlistResult = h.queries.playlist;
    if (!AsyncResult.isSuccess(playlistResult)) {
      const failure = Option.getOrNull(AsyncResult.error(playlistResult));
      if (failure === null)
        return h.section
          .class("playlist-detail")
          .attr("aria-busy", "true")
          .children(
            h.div
              .class("page-head", "playlist-head")
              .children(
                h.div.class("skeleton", "playlist-head-cover"),
                h.div
                  .class("playlist-head-text")
                  .children(
                    h.div.class("skeleton", "skeleton-text").style({ width: "8rem" }),
                    h.div.class("skeleton", "skeleton-text", "playlist-head-title-skeleton"),
                  ),
              ),
            h.div
              .class("skeleton-list")
              .children(Array.from({ length: 6 }, () => h.div.class("skeleton", "skeleton-row"))),
          );
      return h.section
        .class("playlist-detail")
        .children(
          h.div
            .class("empty-state")
            .children(
              h.strong(
                failure.status === 404
                  ? t("playlist.detail.notFound")
                  : t("playlist.detail.loadFailed"),
              ),
              h.a
                .attr("href", "/playlists")
                .class("btn btn-secondary")
                .children(t("playlist.detail.back")),
            ),
        );
    }

    const playlist = playlistResult.value;
    const itemsResult = h.queries.items;
    const items = visibleItems(itemsResult);
    const ruleDriven = usesRule(playlist);
    const menuItems = [
      ...(ruleDriven && !playlist.frozen
        ? [{ value: "freeze", label: t("playlist.detail.freeze") }]
        : []),
      { value: "delete", label: t("playlist.detail.delete") },
    ];

    const menu = Menu(h, {
      props: { open: model.menuOpen, items: menuItems, side: "bottom", align: "end" },
      onEmit: {
        RequestedOpen: () => PlaylistDetailMessage.RequestedOpenMenu(),
        RequestedClose: () => PlaylistDetailMessage.RequestedCloseMenu(),
        Picked: ({ value }) => PlaylistDetailMessage.PickedMenu({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
      },
      view: (actions) =>
        h.div.class("menu-host").children(
          actions
            .trigger({ element: h.button })
            .attrs({ type: "button", "aria-label": t("playlist.detail.more") })
            .class("btn btn-secondary btn-icon")
            .children("⋯"),
          actions.positioner(h.div.class("menu-positioner")).children(
            actions.popup(h.div.class("menu-popup")).children(
              menuItems.map((item) =>
                actions
                  .item({ element: h.div, value: item.value })
                  .class("menu-item")
                  .attr("data-tone", item.value === "delete" ? "danger" : undefined)
                  .children(item.label),
              ),
            ),
          ),
        ),
    });

    const head = h.header.class("page-head", "playlist-head").children(
      CoverArt(h, {
        kind: "playlist",
        id: playlist.id,
        coverId: playlist.coverId,
        title: playlist.name,
        size: "lg",
        smart: ruleDriven,
      }),
      h.div.class("playlist-head-text").children(
        h.a
          .attr("href", "/playlists")
          .class("playlist-eyebrow")
          .children(t(`playlist.eyebrow.${playlist.mode}`)),
        h.h1(playlist.name),
        h.p.children(metaLine(playlist)),
        playlist.rule !== null && h.p.class("mono", "playlist-rule").children(playlist.rule),
        h.div.class("page-actions").children(
          h.button
            .attr("type", "button")
            .class("btn btn-primary btn-lg")
            .disabled(items.length === 0)
            .on("click", PlaylistDetailMessage.ClickedPlay({ index: 0 }))
            .children(t("playlist.detail.play")),
          h.button
            .attr("type", "button")
            .class("btn btn-secondary btn-lg")
            .disabled(items.length === 0)
            .on("click", PlaylistDetailMessage.ClickedShuffle())
            .children(t("playlist.detail.shuffle")),
          menu,
        ),
      ),
    );

    const rowActions = (item: PlaylistItem) => {
      const title = item.track.title;
      const action = (options: {
        readonly label: string;
        readonly aria: string;
        readonly message: typeof PlaylistDetailMessage.Type;
      }) =>
        h.button
          .attr("type", "button")
          .class("btn btn-ghost btn-sm")
          .attr("aria-label", options.aria)
          .on("click", options.message)
          .children(options.label);
      if (!ruleDriven)
        return [
          action({
            label: t("playlist.row.remove"),
            aria: t("playlist.row.removeLabel", { title }),
            message: PlaylistDetailMessage.ClickedRemoveItem({ trackId: item.trackId }),
          }),
        ];
      if (item.origin === "pin")
        return [
          action({
            label: t("playlist.row.unpin"),
            aria: t("playlist.row.unpinLabel", { title }),
            message: PlaylistDetailMessage.ClickedRemoveItem({ trackId: item.trackId }),
          }),
        ];
      return [
        action({
          label: t("playlist.row.pin"),
          aria: t("playlist.row.pinLabel", { title }),
          message: PlaylistDetailMessage.ClickedPin({ trackId: item.trackId }),
        }),
        action({
          label: t("playlist.row.exclude"),
          aria: t("playlist.row.excludeLabel", { title }),
          message: PlaylistDetailMessage.ClickedExclude({ trackId: item.trackId }),
        }),
      ];
    };

    const rows = items.map((item, position) =>
      h.div
        .key(item.trackId)
        .class("row", "playlist-row")
        .children(
          h.button
            .attr("type", "button")
            .class("playlist-row-cover")
            .attr("aria-label", t("playlist.row.play", { title: item.track.title }))
            .on("click", PlaylistDetailMessage.ClickedPlay({ index: position }))
            .children(
              CoverArt(h, {
                kind: "album",
                id: item.track.albumId,
                coverId: item.track.coverId,
                title: item.track.albumTitle,
                size: "sm",
              }),
            ),
          h.div
            .class("title")
            .children(
              h.span(item.track.title),
              h.small(`${artistsOf(item)} — ${item.track.albumTitle}`),
            ),
          ruleDriven &&
            item.origin === "pin" &&
            h.span.class("chip").attr("data-kind", "gen").children(t("playlist.row.pinned")),
          h.span
            .class("playlist-row-duration", "mono")
            .children(formatDuration(item.track.durationMs / 1000)),
          h.div
            .class("playlist-row-actions")
            .children(
              rowActions(item),
              DownloadButton(h, { key: item.trackId, props: { track: item.track } }),
            ),
        ),
    );

    const empty = AsyncResult.isSuccess(itemsResult) && items.length === 0;
    const body = AsyncResult.isFailure(itemsResult)
      ? LoadError(h, {
          message: t("playlist.detail.loadFailed"),
          retry: PlaylistDetailMessage.ClickedRetryItems(),
        })
      : !AsyncResult.isSuccess(itemsResult)
        ? h.div
            .class("skeleton-list")
            .children(Array.from({ length: 6 }, () => h.div.class("skeleton", "skeleton-row")))
        : empty
          ? ruleDriven
            ? h.div
                .class("empty-state")
                .children(
                  h.strong(t("playlist.detail.emptyRuleTitle")),
                  h.p(t("playlist.detail.emptyRuleBody")),
                )
            : h.div
                .class("empty-state")
                .children(
                  h.strong(t("playlist.detail.emptyManualTitle")),
                  h.p(t("playlist.detail.emptyManualBody")),
                  h.a
                    .attr("href", "/library")
                    .class("btn btn-primary")
                    .children(t("playlist.detail.emptyManualCta")),
                )
          : h.div.class("playlist-rows").children(rows);

    return h.section.class("playlist-detail").children(
      head,
      body,
      ConfirmDialog(h, {
        key: "freeze-playlist",
        open: model.confirm === "freeze",
        title: t("playlist.freeze.title", { name: playlist.name }),
        description: t("playlist.freeze.description", {
          tracks: countLabel({ count: items.length, noun: "tracks" }),
        }),
        confirmLabel: t("playlist.freeze.confirm"),
        tone: "danger",
        onConfirm: PlaylistDetailMessage.ConfirmedFreeze(),
        onCancel: PlaylistDetailMessage.CancelledConfirm(),
      }),
      ConfirmDialog(h, {
        key: "delete-playlist",
        open: model.confirm === "delete",
        title: t("playlist.delete.title", { name: playlist.name }),
        description: t("playlist.delete.description"),
        confirmLabel: t("playlist.delete.confirm"),
        tone: "danger",
        onConfirm: PlaylistDetailMessage.ConfirmedDelete(),
        onCancel: PlaylistDetailMessage.CancelledConfirm(),
      }),
    );
  },
});

export const PlaylistDetailPage = PlaylistDetailPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      GetPlaylist.layer,
      ListPlaylistItems.layer,
      FreezePlaylist.layer,
      DeletePlaylist.layer,
      MarkPlaylistItem.layer,
      RemovePlaylistItem.layer,
      RetryPlaylistItems.layer,
      PlayPlaylist.layer,
    ),
  ),
);
