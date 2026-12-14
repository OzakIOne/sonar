import { Command, Component, Head, Mount, Query, Router, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Random, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration, formatTotalDuration } from "../lib/format.ts";
import { FocusPlaylist, focusPlaylist, inspector } from "../lib/inspector.ts";
import { player, playQueue, toggleShuffle } from "../lib/player.ts";
import { ShowToast, Toasts, ToastTone } from "../lib/toast.ts";
import {
  isCollectionOffline,
  startCollectionRadio,
  toggleCollectionOffline,
} from "./collection-commands.ts";
import { offline } from "../lib/offline.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { CoverArt } from "./cover-art.ts";
import { DownloadButton } from "./download-button.ts";
import { LoadError } from "./page-kit.ts";
import { ShareButton } from "./share-button.ts";
import {
  MoveDirection,
  PlaylistMove,
  planPlaylistMove,
  positionBetween,
} from "./playlist-order.ts";
import { ListPlaylistFolders } from "./playlist-folders.ts";
import { ListPlaylists } from "./playlists.ts";
import { ApiFailure, decodeFailure, decodeInto, fetchFailure, RecentPlaylists } from "./queries.ts";
import { Playlist, PlaylistItemDetail as playlistItemSchema, Track } from "./schemas.ts";

const t = createTranslator("fr");

type PlaylistItem = typeof playlistItemSchema.Type;
type PlaylistRecord = typeof Playlist.Type;

const PlaylistDetailProps = Schema.Struct({ playlistId: Schema.String });
const FolderChoice = Schema.Struct({ id: Schema.String, name: Schema.String });

const renameFieldId = "playlist-rename-input";
const folderFieldId = "playlist-folder-select";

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

const PlaylistPage = Schema.Struct({
  items: Schema.Array(playlistItemSchema),
  total: Schema.Number,
});

const fetchPlaylistPage = Effect.fn("playlistDetail/fetchPlaylistPage")((playlistId: string) =>
  fetchFailure(() => api.playlists.items(playlistId, { limit: 200 })).pipe(
    Effect.flatMap(decodeInto(PlaylistPage)),
  ),
);

export class ListPlaylistItems extends Query.Service<ListPlaylistItems>()(
  "playlistDetail/ListPlaylistItems",
  {
    args: { playlistId: Schema.String },
    success: PlaylistPage,
    error: ApiFailure,
    staleTime: "0 millis",
  },
) {
  static readonly layer = this.toLayer(({ playlistId }) => fetchPlaylistPage(playlistId));
}

const ConfirmKind = Schema.Literals(["freeze", "delete"]);
const RowAction = Schema.Literals(["pin", "exclusion", "remove"]);

export const PlaylistDetailMessage = UiSchema.TaggedEnum({
  FocusedPlaylist: { playlist: Schema.NullOr(Playlist) },
  ClickedPlay: { index: Schema.Number },
  ClickedShuffle: {},
  RequestedOpenMenu: {},
  RequestedCloseMenu: {},
  PickedMenu: { value: Schema.String },
  UpdatedRenameDraft: { name: Schema.String },
  SubmittedRename: {},
  UpdatedFolderDraft: { folderId: Schema.String },
  LoadedFolderChoices: { folders: Schema.Array(FolderChoice) },
  SubmittedMoveToFolder: {},
  CancelledMoveToFolder: {},
  SucceededMoveToFolder: {},
  CancelledRename: {},
  CancelledConfirm: {},
  ConfirmedFreeze: {},
  ConfirmedDelete: {},
  ClickedPin: { trackId: Schema.String },
  ClickedExclude: { trackId: Schema.String },
  ClickedRemoveItem: { trackId: Schema.String },
  RequestedMoveItem: { trackId: Schema.String, direction: MoveDirection },
  ClickedRetryOrder: {},
  FocusedRetryOrder: {},
  BlurredRetryOrder: {},
  ReadPlaylistOrder: { announcement: Schema.String },
  FailedMoveItem: { reason: Schema.Literals(["gap", "lookahead", "write", "read"]) },
  SucceededRename: {},
  SucceededFreeze: {},
  SucceededDelete: {},
  SucceededWriteItems: { action: RowAction },
  ClickedRetryItems: {},
  FailedAction: { code: Schema.String },
  CompletedCollectionAction: { message: Schema.String, tone: ToastTone },
  ChangedOffline: { trackIds: Schema.Array(Schema.String) },
});

const TogglePlaylistOffline = Command.make(
  "playlistDetail/TogglePlaylistOffline",
  { args: { tracks: Schema.Array(Track), remove: Schema.Boolean } },
  (options) =>
    toggleCollectionOffline(options).pipe(
      Effect.map((outcome) => PlaylistDetailMessage.CompletedCollectionAction(outcome)),
    ),
);

const StartPlaylistRadio = Command.make(
  "playlistDetail/StartPlaylistRadio",
  { args: { tracks: Schema.Array(Track) } },
  ({ tracks }) =>
    startCollectionRadio(tracks).pipe(
      Effect.map((outcome) => PlaylistDetailMessage.CompletedCollectionAction(outcome)),
    ),
);

const PlaylistDetailModel = Schema.Struct({
  menuOpen: Schema.Boolean,
  confirm: Schema.NullOr(ConfirmKind),
  busy: Schema.Boolean,
  pendingTrackId: Schema.NullOr(Schema.String),
  removingTrackId: Schema.NullOr(Schema.String),
  orderState: Schema.Literals(["ready", "working", "unconfirmed", "reconciling"]),
  orderAnnouncement: Schema.String,
  retryOrderFocused: Schema.Boolean,
  renaming: Schema.Boolean,
  renameDraft: Schema.String,
  movingToFolder: Schema.Boolean,
  folderDraft: Schema.String,
  folderChoices: Schema.Array(FolderChoice),
  offlineIds: Schema.Array(Schema.String),
  collectionBusy: Schema.Boolean,
});

const playlistEntries = (playlistId: string) => [
  GetPlaylist.entry({ playlistId }),
  ListPlaylistItems.entry({ playlistId }),
  ListPlaylists.entry({}),
  RecentPlaylists.entry({}),
];

const toMessage =
  (success: typeof PlaylistDetailMessage.Type) =>
  <Value>(effect: Effect.Effect<Value, ApiFailure>) =>
    effect.pipe(
      Effect.match({
        onSuccess: () => success,
        onFailure: (error) => PlaylistDetailMessage.FailedAction({ code: error.code }),
      }),
    );

export class RenamePlaylist extends Command.Service<RenamePlaylist>()(
  "playlistDetail/RenamePlaylist",
  {
    args: { playlistId: Schema.String, name: Schema.String },
    success: PlaylistDetailMessage,
    mode: "switch",
    invalidates: ({ playlistId }) => playlistEntries(playlistId),
  },
) {
  static readonly layer = this.toLayer(({ playlistId, name }) =>
    fetchFailure(() => api.playlists.update(playlistId, { name })).pipe(
      toMessage(PlaylistDetailMessage.SucceededRename()),
    ),
  );
}

export class MovePlaylistToFolder extends Command.Service<MovePlaylistToFolder>()(
  "playlistDetail/MovePlaylistToFolder",
  {
    args: { playlistId: Schema.String, folderId: Schema.NullOr(Schema.String) },
    success: PlaylistDetailMessage,
    mode: "switch",
    invalidates: ({ playlistId }) => [
      ...playlistEntries(playlistId),
      ListPlaylistFolders.entry({}),
    ],
  },
) {
  static readonly layer = this.toLayer(({ playlistId, folderId }) =>
    fetchFailure(() => api.playlists.update(playlistId, { folderId })).pipe(
      toMessage(PlaylistDetailMessage.SucceededMoveToFolder()),
    ),
  );
}

export class LoadFolderChoices extends Command.Service<LoadFolderChoices>()(
  "playlistDetail/LoadFolderChoices",
  { args: {}, success: PlaylistDetailMessage, mode: "switch" },
) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.playlistFolders.list({ limit: 200 })).pipe(
      Effect.match({
        onSuccess: (page) =>
          PlaylistDetailMessage.LoadedFolderChoices({
            folders: page.items.map((folder) => ({ id: folder.id, name: folder.name })),
          }),
        onFailure: (error) => PlaylistDetailMessage.FailedAction({ code: error.code }),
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
    invalidates: ({ playlistId }) => playlistEntries(playlistId),
  },
) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    fetchFailure(() => api.playlists.freeze(playlistId)).pipe(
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
    fetchFailure(() => api.playlists.remove(playlistId)).pipe(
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
    fetchFailure(() => api.playlists.addItem(playlistId, { trackId, origin })).pipe(
      toMessage(PlaylistDetailMessage.SucceededWriteItems({ action: origin })),
    ),
  );
}

export class ShowUndoRemoveItem extends Command.Service<ShowUndoRemoveItem>()(
  "playlistDetail/ShowUndoRemoveItem",
  {
    args: { playlistId: Schema.String, trackId: Schema.String },
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toasts = yield* Toasts;
      const cache = yield* Query.Cache;
      return ({ playlistId, trackId }) =>
        toasts.show({
          message: rowToastMessage("remove"),
          tone: "neutral",
          action: {
            label: t("queue.undo"),
            onAction: Effect.tryPromise(() =>
              api.playlists.addItem(playlistId, { trackId, origin: "manual" }),
            ).pipe(
              Effect.andThen(
                Effect.all(
                  [
                    GetPlaylist.invalidate({ playlistId }),
                    ListPlaylistItems.invalidate({ playlistId }),
                    ListPlaylists.invalidate({}),
                    RecentPlaylists.invalidate({}),
                  ],
                  { discard: true },
                ),
              ),
              Effect.provideService(Query.Cache, cache),
              Effect.ignore,
            ),
          },
        });
    }),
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
    fetchFailure(() => api.playlists.removeItem(playlistId, trackId)).pipe(
      toMessage(PlaylistDetailMessage.SucceededWriteItems({ action: "remove" })),
    ),
  );
}

const movePosition = Effect.fn("playlistDetail/movePosition")(function* (input: {
  readonly playlistId: string;
  readonly move: typeof PlaylistMove.Type;
}) {
  const { move, playlistId } = input;
  if (move.tailOffset === null) return positionBetween(move);
  const edge = yield* fetchFailure(() =>
    api.playlists.items(playlistId, { offset: move.tailOffset, limit: 2 }),
  );
  const [neighbor, following] = edge.items;
  if (
    neighbor?.trackId !== move.neighborId ||
    neighbor.position !== move.lower ||
    following === undefined
  ) {
    return null;
  }
  return positionBetween({ lower: neighbor.position, upper: following.position });
});

const orderAnnouncement = (
  page: typeof PlaylistPage.Type,
  move: typeof PlaylistMove.Type | null,
) => {
  if (move === null) return t("playlist.order.refreshed");
  const index = move.destination;
  const item = page.items[index];
  const neighbor = page.items[index + (move.direction === "up" ? 1 : -1)];
  return item?.trackId === move.trackId && neighbor?.trackId === move.neighborId
    ? t("playlist.order.moved", { title: item.track.title, index: index + 1 })
    : t("playlist.order.changed");
};

export class ConfirmPlaylistOrder extends Command.Service<ConfirmPlaylistOrder>()(
  "playlistDetail/ConfirmPlaylistOrder",
  {
    args: { playlistId: Schema.String, move: Schema.NullOr(PlaylistMove) },
    success: PlaylistDetailMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const fetchItems = yield* ListPlaylistItems;
      return Effect.fn("playlistDetail/confirmPlaylistOrder")(function* ({ playlistId, move }) {
        if (move !== null) {
          const planned = yield* Effect.option(movePosition({ playlistId, move }));
          if (Option.isNone(planned))
            return PlaylistDetailMessage.FailedMoveItem({ reason: "lookahead" });
          const position = planned.value;
          if (position === null) return PlaylistDetailMessage.FailedMoveItem({ reason: "gap" });
          const failure = yield* fetchFailure(() =>
            api.playlists.updateItem({ playlistId, trackId: move.trackId, body: { position } }),
          ).pipe(Effect.match({ onSuccess: () => null, onFailure: (failure) => failure }));
          if (failure !== null) {
            const rejected =
              failure.status >= 400 && failure.status < 500 && failure.status !== 408;
            return PlaylistDetailMessage.FailedMoveItem({ reason: rejected ? "write" : "read" });
          }
        }
        yield* ListPlaylistItems.invalidate({ playlistId });
        return yield* ListPlaylistItems.get({ playlistId }).pipe(
          Effect.provideService(ListPlaylistItems, fetchItems),
          Effect.match({
            onSuccess: (page) =>
              PlaylistDetailMessage.ReadPlaylistOrder({
                announcement: orderAnnouncement(page, move),
              }),
            onFailure: () => PlaylistDetailMessage.FailedMoveItem({ reason: "read" }),
          }),
        );
      });
    }),
  ).pipe(Layer.provide(ListPlaylistItems.layer));
}

class RetryPlaylistItems extends Command.Service<RetryPlaylistItems>()(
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
      if (!shuffle) return playQueue({ tracks, start });
      if (!player.shuffle()) toggleShuffle();
      const first = yield* Random.nextIntBetween(0, tracks.length, { halfOpen: true });
      return playQueue({ tracks, start: first });
    }),
  );
}

const RestoreOrderFocus = Mount.make("RestoreOrderFocus", {}, (section: HTMLElement) =>
  Effect.sync(() => {
    if (
      section.querySelector("[data-retry-playlist-order]") === section.ownerDocument.activeElement
    )
      section.focus({ preventScroll: true });
    return Component.noop;
  }),
);

const PlaylistDetailDef = Html.component({
  name: "PlaylistDetailPage",
  restore: (model): typeof PlaylistDetailModel.Type => ({
    ...model,
    menuOpen: false,
    confirm: null,
    busy: false,
    pendingTrackId: null,
    removingTrackId: null,
    orderState: "ready",
    orderAnnouncement: "",
    retryOrderFocused: false,
    renaming: false,
    renameDraft: "",
    movingToFolder: false,
    folderDraft: "",
    folderChoices: [],
    collectionBusy: false,
  }),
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
  result: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<PlaylistItem> }, ApiFailure>,
): ReadonlyArray<PlaylistItem> =>
  Option.match(AsyncResult.value(result), {
    onNone: () => [],
    onSome: (page) => page.items.filter((item) => item.origin !== "exclusion"),
  });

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

const subtitleOf = (track: {
  readonly artists: ReadonlyArray<{ readonly name: string }>;
  readonly albumTitle: string;
}): string =>
  [
    track.artists
      .map((artist) => artist.name.trim())
      .filter((name) => name.length > 0)
      .join(", "),
    track.albumTitle.trim(),
  ]
    .filter((part) => part.length > 0)
    .join(" — ");

const rowToastMessage = (action: typeof RowAction.Type): string => {
  if (action === "pin") return t("playlist.row.pinnedToast");
  if (action === "exclusion") return t("playlist.row.excludedToast");
  return t("playlist.row.removedToast");
};

const playlistFromQueries = ($: {
  readonly queries: { readonly playlist: AsyncResult.AsyncResult<PlaylistRecord, ApiFailure> };
}): PlaylistRecord | null =>
  AsyncResult.isSuccess($.queries.playlist) ? $.queries.playlist.value : null;

const PlaylistDetailPageNoDeps = PlaylistDetailDef.make({
  init: () => ({
    menuOpen: false,
    confirm: null,
    busy: false,
    pendingTrackId: null,
    removingTrackId: null,
    orderState: "ready",
    orderAnnouncement: "",
    retryOrderFocused: false,
    renaming: false,
    renameDraft: "",
    movingToFolder: false,
    folderDraft: "",
    folderChoices: [],
    offlineIds: [],
    collectionBusy: false,
  }),
  update: {
    FocusedPlaylist: ($, { playlist }) => $.run(FocusPlaylist.make({ playlist })),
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
      if (value === "rename") {
        const playlist = playlistFromQueries($);
        return $.evolve({
          menuOpen: false,
          renaming: true,
          renameDraft: playlist?.name ?? "",
        });
      }
      if (value === "folder") {
        return $.evolve({
          menuOpen: false,
          movingToFolder: true,
          folderDraft: playlistFromQueries($)?.folderId ?? "",
        }).run(LoadFolderChoices.make({}));
      }
      if ((value === "radio" || value === "offline") && $.model.collectionBusy)
        return $.evolve({ menuOpen: false });
      if (value === "radio") {
        const tracks = visibleItems($.queries.items).map((item) => item.track);
        return $.evolve({ menuOpen: false, collectionBusy: true }).run(
          StartPlaylistRadio.make({ tracks }),
        );
      }
      if (value === "offline") {
        const tracks = visibleItems($.queries.items).map((item) => item.track);
        const remove = isCollectionOffline({
          trackIds: tracks.map((track) => track.id),
          offlineIds: $.model.offlineIds,
        });
        return $.evolve({ menuOpen: false, collectionBusy: true }).run(
          TogglePlaylistOffline.make({ tracks, remove }),
        );
      }
      if (value === "freeze") return $.evolve({ menuOpen: false, confirm: "freeze" });
      if (value === "delete") return $.evolve({ menuOpen: false, confirm: "delete" });
      return $.evolve({ menuOpen: false });
    },
    UpdatedRenameDraft: ($, { name }) => $.evolve({ renameDraft: name }),
    CancelledRename: ($) =>
      $.model.busy ? $.model : $.evolve({ renaming: false, renameDraft: "" }),
    SubmittedRename: ($) => {
      const name = $.model.renameDraft.trim();
      const current = playlistFromQueries($)?.name.trim() ?? "";
      if ($.model.busy || name.length === 0) return $.model;
      if (name === current) return $.evolve({ renaming: false, renameDraft: "" });
      return $.evolve({ busy: true }).run(
        RenamePlaylist.make({ playlistId: $.props.playlistId, name }),
      );
    },
    LoadedFolderChoices: ($, { folders }) => $.evolve({ folderChoices: folders }),
    UpdatedFolderDraft: ($, { folderId }) => $.evolve({ folderDraft: folderId }),
    CancelledMoveToFolder: ($) =>
      $.model.busy ? $.model : $.evolve({ movingToFolder: false, folderDraft: "" }),
    SubmittedMoveToFolder: ($) => {
      if ($.model.busy) return $.model;
      const folderId = $.model.folderDraft === "" ? null : $.model.folderDraft;
      if ((playlistFromQueries($)?.folderId ?? null) === folderId) {
        return $.evolve({ movingToFolder: false, folderDraft: "" });
      }
      return $.evolve({ busy: true }).run(
        MovePlaylistToFolder.make({ playlistId: $.props.playlistId, folderId }),
      );
    },
    SucceededMoveToFolder: ($) =>
      $.evolve({ busy: false, movingToFolder: false, folderDraft: "" }).run(
        ShowToast.make({ message: t("playlist.folder.movedPlaylist"), tone: "success" }),
      ),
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
      $.model.pendingTrackId !== null
        ? $.model
        : $.evolve({ pendingTrackId: trackId }).run(
            MarkPlaylistItem.make({ playlistId: $.props.playlistId, trackId, origin: "pin" }),
          ),
    ClickedExclude: ($, { trackId }) =>
      $.model.pendingTrackId !== null
        ? $.model
        : $.evolve({ pendingTrackId: trackId }).run(
            MarkPlaylistItem.make({ playlistId: $.props.playlistId, trackId, origin: "exclusion" }),
          ),
    ClickedRemoveItem: ($, { trackId }) =>
      $.model.pendingTrackId !== null || $.model.orderState !== "ready"
        ? $.model
        : $.evolve({ pendingTrackId: trackId, removingTrackId: trackId }).run(
            RemovePlaylistItem.make({ playlistId: $.props.playlistId, trackId }),
          ),
    RequestedMoveItem: ($, { trackId, direction }) => {
      const page = $.queries.items;
      if (
        $.model.orderState !== "ready" ||
        $.model.pendingTrackId !== null ||
        $.model.busy ||
        playlistFromQueries($)?.mode !== "manual" ||
        !AsyncResult.isSuccess(page) ||
        page.waiting
      )
        return $.model;
      const move = planPlaylistMove({
        items: visibleItems(page),
        total: page.value.total,
        trackId,
        direction,
      });
      if (move === null) return $.model;
      return $.evolve({ orderState: "working", orderAnnouncement: "" }).run(
        ConfirmPlaylistOrder.make({ playlistId: $.props.playlistId, move }),
      );
    },
    ClickedRetryOrder: ($) =>
      $.model.orderState === "unconfirmed"
        ? $.evolve({ orderState: "reconciling", orderAnnouncement: "" }).run(
            ConfirmPlaylistOrder.make({ playlistId: $.props.playlistId, move: null }),
          )
        : $.model,
    FocusedRetryOrder: ($) => $.evolve({ retryOrderFocused: true }),
    BlurredRetryOrder: ($) => $.evolve({ retryOrderFocused: false }),
    ReadPlaylistOrder: ($, { announcement }) =>
      $.evolve({ orderState: "ready", orderAnnouncement: announcement }),
    FailedMoveItem: ($, { reason }) =>
      $.evolve({
        orderState: reason === "read" ? "unconfirmed" : "ready",
        orderAnnouncement: t(`playlist.order.${reason}`),
      }),
    SucceededRename: ($) =>
      $.evolve({ busy: false, renaming: false, renameDraft: "" }).run(
        ShowToast.make({ message: t("playlist.detail.renamed"), tone: "success" }),
      ),
    SucceededFreeze: ($) =>
      $.evolve({ busy: false, confirm: null }).run(
        ShowToast.make({ message: t("playlist.freeze.done"), tone: "success" }),
      ),
    SucceededDelete: ($) =>
      $.evolve({ busy: false, confirm: null }).run(
        ShowToast.make({ message: t("playlist.delete.done"), tone: "success" }),
        Router.push(AppRoute, AppRoute.Playlists()).pipe(Command.asNoop),
      ),
    SucceededWriteItems: ($, { action }) => {
      const playlist = playlistFromQueries($);
      const removedTrackId = $.model.removingTrackId;
      const toast =
        action === "remove" && removedTrackId !== null
          ? ShowUndoRemoveItem.make({ playlistId: $.props.playlistId, trackId: removedTrackId })
          : ShowToast.make({
              message: rowToastMessage(action),
              tone: action === "pin" ? "success" : "neutral",
            });
      const next = $.evolve({ pendingTrackId: null, removingTrackId: null });
      return playlist === null
        ? next.run(toast)
        : next.run(FocusPlaylist.make({ playlist }), toast);
    },
    ClickedRetryItems: ($) => $.run(RetryPlaylistItems.make({ playlistId: $.props.playlistId })),
    FailedAction: ($, { code }) =>
      $.evolve({ busy: false, confirm: null, pendingTrackId: null, removingTrackId: null }).run(
        ShowToast.make({ message: failureMessage(code), tone: "danger" }),
      ),
    CompletedCollectionAction: ($, { message, tone }) =>
      $.evolve({ collectionBusy: false }).run(ShowToast.make({ message, tone })),
    ChangedOffline: ($, { trackIds }) => $.evolve({ offlineIds: trackIds }),
  },
  subscriptions: ({ props }) => [
    Subscription.make("playlistDetail/inspector", props.playlistId, (playlistId) =>
      Stream.unwrap(
        Effect.acquireRelease(
          Effect.sync(() => {
            if (inspector.playlist()?.id !== playlistId) focusPlaylist(null);
          }),
          () =>
            Effect.sync(() => {
              if (inspector.playlist()?.id === playlistId) focusPlaylist(null);
            }),
        ).pipe(Effect.as(Stream.never)),
      ),
    ),
    Subscription.make("playlistDetail/offline", "offline", () =>
      offline.entries().pipe(
        Stream.map((entries) => entries.map((entry) => entry.trackId)),
        Stream.map((trackIds) => PlaylistDetailMessage.ChangedOffline({ trackIds })),
      ),
    ),
  ],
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
    const items = visibleItems(itemsResult).filter(
      (item) => item.trackId !== model.removingTrackId,
    );
    const ruleDriven = usesRule(playlist);
    const menuItems = [
      ...(items.length > 0
        ? [
            { value: "radio", label: t("track.menu.radio"), disabled: model.collectionBusy },
            {
              value: "offline",
              disabled: model.collectionBusy,
              label: model.collectionBusy
                ? t("track.toast.collectionOfflineBusy")
                : t(
                    isCollectionOffline({
                      trackIds: items.map((item) => item.trackId),
                      offlineIds: model.offlineIds,
                    })
                      ? "track.menu.removeOffline"
                      : "track.menu.keepOffline",
                  ),
            },
          ]
        : []),
      { value: "rename", label: t("playlist.detail.rename") },
      { value: "folder", label: t("playlist.folder.move") },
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

    const folderForm = h.form
      .class("inline-form", "playlist-folder-move")
      .on("submit", PlaylistDetailMessage.SubmittedMoveToFolder())
      .children(
        h.label.attr("for", folderFieldId).children(t("playlist.folder.moveLabel")),
        h.select
          .class("select")
          .attr("id", folderFieldId)
          .value(model.folderDraft)
          .on("change", ({ value }) =>
            PlaylistDetailMessage.UpdatedFolderDraft({ folderId: value }),
          )
          .on("keydown", ({ key }) =>
            key === "Escape" ? PlaylistDetailMessage.CancelledMoveToFolder() : undefined,
          )
          .children(
            h.option.attr("value", "").children(t("playlist.folder.none")),
            model.folderChoices.map((folder) =>
              h.option.key(folder.id).attr("value", folder.id).children(folder.name),
            ),
          ),
        h.button
          .attr("type", "submit")
          .class("btn btn-primary btn-sm")
          .disabled(model.busy)
          .children(t("playlist.folder.moveSave")),
        h.button
          .attr("type", "button")
          .class("btn btn-ghost btn-sm")
          .disabled(model.busy)
          .on("click", PlaylistDetailMessage.CancelledMoveToFolder())
          .children(t("ui.confirm.cancel")),
      );

    const titleBlock = model.renaming
      ? h.form
          .class("inline-form")
          .on("submit", PlaylistDetailMessage.SubmittedRename())
          .children(
            h.label
              .class("visually-hidden")
              .attr("for", renameFieldId)
              .children(t("playlist.detail.rename")),
            h.input
              .class("input")
              .attrs({
                id: renameFieldId,
                autocomplete: "off",
                "aria-label": t("playlist.detail.rename"),
              })
              .value(model.renameDraft)
              .on("input", ({ value }) => PlaylistDetailMessage.UpdatedRenameDraft({ name: value }))
              .on("keydown", ({ key }) =>
                key === "Escape" ? PlaylistDetailMessage.CancelledRename() : undefined,
              ),
            h.button
              .attr("type", "submit")
              .class("btn btn-primary btn-sm")
              .disabled(model.busy || model.renameDraft.trim().length === 0)
              .children(t("playlist.detail.renameSave")),
            h.button
              .attr("type", "button")
              .class("btn btn-ghost btn-sm")
              .disabled(model.busy)
              .on("click", PlaylistDetailMessage.CancelledRename())
              .children(t("ui.confirm.cancel")),
          )
      : h.h1(playlist.name);

    const head = h.header.class("page-head", "playlist-head").children(
      CoverArt(h, {
        kind: "playlist",
        id: playlist.id,
        coverId: playlist.coverId,
        title: playlist.name,
        size: "lg",
        smart: ruleDriven,
        priority: "high",
      }),
      h.div.class("playlist-head-text").children(
        h.a
          .attr("href", "/playlists")
          .class("playlist-eyebrow")
          .children(t(`playlist.eyebrow.${playlist.mode}`)),
        titleBlock,
        h.p.children(metaLine(playlist)),
        model.movingToFolder && folderForm,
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
          ShareButton(h, {
            key: `playlist-share-${playlist.id}`,
            props: { targetType: "playlist", targetId: playlist.id },
          }),
          menu,
        ),
      ),
    );

    const rowBusy =
      model.pendingTrackId !== null ||
      h.isRunning(MarkPlaylistItem) ||
      h.isRunning(RemovePlaylistItem) ||
      model.orderState !== "ready";

    const moveButton = ({
      item,
      direction,
      atEdge,
    }: {
      readonly item: PlaylistItem;
      readonly direction: typeof MoveDirection.Type;
      readonly atEdge: boolean;
    }) =>
      h.button
        .key(direction)
        .attrs({
          type: "button",
          "aria-disabled":
            atEdge || rowBusy || model.busy || itemsResult.waiting ? "true" : undefined,
          "aria-label": t(`playlist.order.${direction}`, { title: item.track.title }),
          title: t(`playlist.order.${direction}`, { title: item.track.title }),
          tabindex: atEdge ? "-1" : undefined,
        })
        .class("btn", "btn-ghost", "btn-icon", "btn-sm", "playlist-move")
        .on("click", PlaylistDetailMessage.RequestedMoveItem({ trackId: item.trackId, direction }))
        .children(h.span.attr("aria-hidden", "true").children(direction === "up" ? "↑" : "↓"));

    const rowActions = (item: PlaylistItem, index: number) => {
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
          .disabled(rowBusy)
          .on("click", options.message)
          .children(options.label);
      if (!ruleDriven)
        return [
          items.length > 1 && moveButton({ item, direction: "up", atEdge: index === 0 }),
          items.length > 1 &&
            moveButton({ item, direction: "down", atEdge: index === items.length - 1 }),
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

    const rows = items.map((item, position) => {
      const subtitle = subtitleOf(item.track);
      return h.div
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
              h.span.attr("title", item.track.title).children(item.track.title),
              subtitle.length > 0 && h.small.attr("title", subtitle).children(subtitle),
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
              rowActions(item, position),
              DownloadButton(h, { key: item.trackId, props: { track: item.track } }),
            ),
        );
    });

    const empty = AsyncResult.isSuccess(itemsResult) && items.length === 0;
    const retainedOrder = model.orderState !== "ready" && items.length > 0;
    const body =
      AsyncResult.isFailure(itemsResult) && !retainedOrder
        ? LoadError(h, {
            message: t("playlist.detail.loadFailed"),
            retry: PlaylistDetailMessage.ClickedRetryItems(),
          })
        : !AsyncResult.isSuccess(itemsResult) && !retainedOrder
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

    const section = h.section.class("playlist-detail").attr("tabindex", "-1");
    const showRetry =
      model.orderState === "unconfirmed" ||
      model.orderState === "reconciling" ||
      model.retryOrderFocused;
    return (
      model.orderState === "ready" && model.retryOrderFocused
        ? section.onMount(RestoreOrderFocus())
        : section
    ).children(
      head,
      !ruleDriven &&
        h.p.class("playlist-order-status").attr("role", "status").children(model.orderAnnouncement),
      showRetry &&
        h.button
          .attrs({
            type: "button",
            "data-retry-playlist-order": "",
            "aria-disabled": model.orderState === "unconfirmed" ? undefined : "true",
          })
          .class("btn btn-ghost btn-sm")
          .on("click", PlaylistDetailMessage.ClickedRetryOrder())
          .on("focus", PlaylistDetailMessage.FocusedRetryOrder())
          .on("blur", PlaylistDetailMessage.BlurredRetryOrder())
          .children(t("playlist.order.retry")),
      body,
      ConfirmDialog(h, {
        key: "freeze-playlist",
        open: model.confirm === "freeze",
        title: t("playlist.freeze.title", { name: playlist.name }),
        description: t("playlist.freeze.description", {
          tracks: countLabel({ count: playlist.itemCount, noun: "tracks" }),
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
      RenamePlaylist.layer,
      MovePlaylistToFolder.layer,
      LoadFolderChoices.layer,
      FreezePlaylist.layer,
      DeletePlaylist.layer,
      MarkPlaylistItem.layer,
      RemovePlaylistItem.layer,
      ShowUndoRemoveItem.layer,
      ConfirmPlaylistOrder.layer,
      RetryPlaylistItems.layer,
      PlayPlaylist.layer,
    ),
  ),
);
