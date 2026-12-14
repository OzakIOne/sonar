import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Random, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query, QueryClient } from "sigil/query";
import { component, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed, fromStream, onCleanup, watch } from "sigil/signal";
import { libraryRoute, playlistsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration, formatTotalDuration } from "../lib/format.ts";
import { focusPlaylist, inspector } from "../lib/inspector.ts";
import { offline } from "../lib/offline.ts";
import { player, playQueue, toggleShuffle } from "../lib/player.ts";
import { Toasts } from "../lib/toast.ts";
import {
  isCollectionOffline,
  startCollectionRadio,
  toggleCollectionOffline,
} from "./collection-commands.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { CoverArt } from "./cover-art.ts";
import { DownloadButton } from "./download-button.ts";
import { useTitle } from "./head.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import {
  type MoveDirection,
  type PlaylistMove,
  planPlaylistMove,
  positionBetween,
} from "./playlist-order.ts";
import { type ApiFailure, decodeFailure, decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { Playlist, PlaylistItemDetail as playlistItemSchema } from "./schemas.ts";
import { ShareButton } from "./share-button.ts";

const t = createTranslator("fr");

type PlaylistItem = typeof playlistItemSchema.Type;
type PlaylistRecord = typeof Playlist.Type;

const FolderChoice = Schema.Struct({ id: Schema.String, name: Schema.String });

const renameFieldId = "playlist-rename-input";
const folderFieldId = "playlist-folder-select";

const styles = {
  head: css.class({
    display: "flex",
    alignItems: "flex-start",
    gap: "5",
    flexWrap: "wrap",
  }),
  headText: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    flex: "1",
    minWidth: "240px",
  }),
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  menuHost: css.class({
    position: "relative",
    display: "inline-flex",
  }),
  menuPopup: css.class({
    position: "absolute",
    top: "100%",
    right: "0",
    marginTop: "1",
    minWidth: "180px",
    padding: "1",
    borderRadius: "md",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    boxShadow: "pop",
    zIndex: 40,
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  menuItem: css.class({
    display: "flex",
    alignItems: "center",
    width: "full",
    paddingInline: "3",
    paddingBlock: "1.5",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
    _disabled: { opacity: 0.5, cursor: "not-allowed" },
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    padding: "2",
    borderRadius: "sm",
  }),
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  rowActions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1",
  }),
  mono: css.class({
    fontFamily: "mono",
  }),
};

const failureMessage = (code: string): string => {
  if (code === "conflicting_item") return t("playlist.error.conflict");
  if (code === "invalid_playlist_mode") return t("playlist.error.mode");
  if (code === "invalid_query") return t("playlist.error.rule");
  return t("playlist.error.generic");
};

const PlaylistPageSchema = Schema.Struct({
  items: Schema.Array(playlistItemSchema),
  total: Schema.Number,
});

export const GetPlaylist = Query.make({
  name: "playlistDetail/GetPlaylist",
  arg: Schema.Struct({ playlistId: Schema.String }),
  lookup: ({ playlistId }) =>
    fetchFailure(() => api.playlists.get(playlistId)).pipe(
      Effect.flatMap((payload) =>
        Schema.decodeUnknownEffect(Playlist)(payload).pipe(Effect.mapError(decodeFailure)),
      ),
    ),
  keys: ({ playlistId }) => [sonarKeys("playlist", playlistId), sonarKeys("playlists")],
  staleTime: 0,
});

const fetchPlaylistPage = (playlistId: string) =>
  fetchFailure(() => api.playlists.items(playlistId, { limit: 200 })).pipe(
    Effect.flatMap(decodeInto(PlaylistPageSchema)),
  );

export const ListPlaylistItems = Query.make({
  name: "playlistDetail/ListPlaylistItems",
  arg: Schema.Struct({ playlistId: Schema.String }),
  lookup: ({ playlistId }) => fetchPlaylistPage(playlistId),
  keys: ({ playlistId }) => [sonarKeys("playlist", playlistId)],
  staleTime: 0,
});

const ConfirmKind = Schema.Literals(["freeze", "delete"]);
const OrderState = Schema.Literals(["ready", "working", "unconfirmed", "reconciling"]);

const DetailState = Schema.Struct({
  menuOpen: Schema.Boolean,
  confirm: Schema.NullOr(ConfirmKind),
  busy: Schema.Boolean,
  pendingTrackId: Schema.NullOr(Schema.String),
  removingTrackId: Schema.NullOr(Schema.String),
  orderState: OrderState,
  orderAnnouncement: Schema.String,
  renaming: Schema.Boolean,
  renameDraft: Schema.String,
  movingToFolder: Schema.Boolean,
  folderDraft: Schema.String,
  folderChoices: Schema.Array(FolderChoice),
  collectionBusy: Schema.Boolean,
});

const detailMachine = valueMachine({
  name: "playlist-detail",
  schema: DetailState,
  initial: {
    menuOpen: false,
    confirm: null,
    busy: false,
    pendingTrackId: null,
    removingTrackId: null,
    orderState: "ready",
    orderAnnouncement: "",
    renaming: false,
    renameDraft: "",
    movingToFolder: false,
    folderDraft: "",
    folderChoices: [],
    collectionBusy: false,
  },
  events: {
    ToggleMenu: {},
    CloseMenu: {},
    StartRename: { draft: Schema.String },
    UpdateRename: { draft: Schema.String },
    CancelRename: {},
    StartMoveToFolder: { draft: Schema.String },
    LoadedFolderChoices: { folders: Schema.Array(FolderChoice) },
    UpdateFolderDraft: { folderId: Schema.String },
    CancelMoveToFolder: {},
    OpenConfirm: { kind: ConfirmKind },
    CloseConfirm: {},
    SetBusy: { busy: Schema.Boolean },
    SetCollectionBusy: { busy: Schema.Boolean },
    StartRowAction: { trackId: Schema.String, removing: Schema.Boolean },
    EndRowAction: {},
    SucceededRename: {},
    SucceededMoveToFolder: {},
    SucceededConfirm: {},
    FailedAction: {},
    StartOrderMove: {},
    StartOrderReconcile: {},
    OrderReady: { announcement: Schema.String },
    OrderFailed: { unconfirmed: Schema.Boolean, announcement: Schema.String },
  },
  on: {
    ToggleMenu: (state) => ({ ...state, menuOpen: !state.menuOpen }),
    CloseMenu: (state) => ({ ...state, menuOpen: false }),
    StartRename: (state, { draft }) => ({
      ...state,
      menuOpen: false,
      renaming: true,
      renameDraft: draft,
    }),
    UpdateRename: (state, { draft }) => ({ ...state, renameDraft: draft }),
    CancelRename: (state) => (state.busy ? state : { ...state, renaming: false, renameDraft: "" }),
    StartMoveToFolder: (state, { draft }) => ({
      ...state,
      menuOpen: false,
      movingToFolder: true,
      folderDraft: draft,
    }),
    LoadedFolderChoices: (state, { folders }) => ({ ...state, folderChoices: folders }),
    UpdateFolderDraft: (state, { folderId }) => ({ ...state, folderDraft: folderId }),
    CancelMoveToFolder: (state) =>
      state.busy ? state : { ...state, movingToFolder: false, folderDraft: "" },
    OpenConfirm: (state, { kind }) => ({ ...state, menuOpen: false, confirm: kind }),
    CloseConfirm: (state) => (state.busy ? state : { ...state, confirm: null }),
    SetBusy: (state, { busy }) => ({ ...state, busy }),
    SetCollectionBusy: (state, { busy }) => ({ ...state, menuOpen: false, collectionBusy: busy }),
    StartRowAction: (state, { trackId, removing }) => ({
      ...state,
      pendingTrackId: trackId,
      removingTrackId: removing ? trackId : null,
    }),
    EndRowAction: (state) => ({ ...state, pendingTrackId: null, removingTrackId: null }),
    SucceededRename: (state) => ({ ...state, busy: false, renaming: false, renameDraft: "" }),
    SucceededMoveToFolder: (state) => ({
      ...state,
      busy: false,
      movingToFolder: false,
      folderDraft: "",
    }),
    SucceededConfirm: (state) => ({ ...state, busy: false, confirm: null }),
    FailedAction: (state) => ({
      ...state,
      busy: false,
      confirm: null,
      pendingTrackId: null,
      removingTrackId: null,
    }),
    StartOrderMove: (state) => ({ ...state, orderState: "working", orderAnnouncement: "" }),
    StartOrderReconcile: (state) => ({
      ...state,
      orderState: "reconciling",
      orderAnnouncement: "",
    }),
    OrderReady: (state, { announcement }) => ({
      ...state,
      orderState: "ready",
      orderAnnouncement: announcement,
    }),
    OrderFailed: (state, { unconfirmed, announcement }) => ({
      ...state,
      orderState: unconfirmed ? "unconfirmed" : "ready",
      orderAnnouncement: announcement,
    }),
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

const rowToastMessage = (action: "pin" | "exclusion" | "remove"): string => {
  if (action === "pin") return t("playlist.row.pinnedToast");
  if (action === "exclusion") return t("playlist.row.excludedToast");
  return t("playlist.row.removedToast");
};

const movePosition = (input: {
  readonly playlistId: string;
  readonly move: typeof PlaylistMove.Type;
}) =>
  Effect.gen(function* () {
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
  page: typeof PlaylistPageSchema.Type,
  move: typeof PlaylistMove.Type | null,
): string => {
  if (move === null) return t("playlist.order.refreshed");
  const index = move.destination;
  const item = page.items[index];
  const neighbor = page.items[index + (move.direction === "up" ? 1 : -1)];
  return item?.trackId === move.trackId && neighbor?.trackId === move.neighborId
    ? t("playlist.order.moved", { title: item.track.title, index: index + 1 })
    : t("playlist.order.changed");
};

export const PlaylistDetailPage = component((props: { readonly playlistId: string }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const queryClient = yield* QueryClient;
    const toasts = yield* Toasts;
    const router = yield* Effect.serviceOption(Router);
    const run = yield* FiberSet.makeRuntime();
    const state = yield* useMachine(detailMachine);

    const playlistResult = yield* GetPlaylist.use(() => ({ playlistId: props.playlistId }));
    const itemsResult = yield* ListPlaylistItems.use(() => ({ playlistId: props.playlistId }));
    const offlineEntries = yield* fromStream(offline.entries(), offline.list());

    const offlineIds = computed(() => offlineEntries().map((entry) => entry.trackId));

    const currentPlaylist = computed((): PlaylistRecord | null => {
      const current = playlistResult();
      return AsyncResult.isSuccess(current) ? current.value : null;
    });

    watch(() => {
      const current = playlistResult();
      if (AsyncResult.isSuccess(current)) {
        focusPlaylist(current.value);
      } else if (AsyncResult.isFailure(current)) {
        focusPlaylist(null);
      }
    });

    onCleanup(() => {
      if (inspector.playlist()?.id === props.playlistId) {
        focusPlaylist(null);
      }
    });

    useTitle(() => {
      const playlist = currentPlaylist();
      return playlist === null ? `${t("nav.playlists")} · sonar` : `${playlist.name} · sonar`;
    });

    const invalidatePlaylist = () =>
      reactivity.invalidate([sonarKeys("playlist", props.playlistId), sonarKeys("playlists")]);

    const playAt = (index: number): void => {
      const tracks = visibleItems(itemsResult()).map((item) => item.track);
      if (tracks.length === 0) return;
      playQueue({ tracks, start: index });
    };

    const playShuffled = (): void => {
      const tracks = visibleItems(itemsResult()).map((item) => item.track);
      if (tracks.length === 0) return;
      void run(
        Effect.gen(function* () {
          if (!player.shuffle()) toggleShuffle();
          const first = yield* Random.nextIntBetween(0, tracks.length, { halfOpen: true });
          playQueue({ tracks, start: first });
        }),
      );
    };

    const startRadio = (): void => {
      if (state.value().collectionBusy) {
        state.send.CloseMenu();
        return;
      }
      const tracks = visibleItems(itemsResult()).map((item) => item.track);
      state.send.SetCollectionBusy({ busy: true });
      void run(
        startCollectionRadio(tracks).pipe(
          Effect.flatMap((outcome) =>
            Effect.gen(function* () {
              state.send.SetCollectionBusy({ busy: false });
              yield* toasts.show(outcome);
            }),
          ),
        ),
      );
    };

    const toggleOffline = (): void => {
      if (state.value().collectionBusy) {
        state.send.CloseMenu();
        return;
      }
      const tracks = visibleItems(itemsResult()).map((item) => item.track);
      const remove = isCollectionOffline({
        trackIds: tracks.map((track) => track.id),
        offlineIds: offlineIds(),
      });
      state.send.SetCollectionBusy({ busy: true });
      void run(
        toggleCollectionOffline({ tracks, remove }).pipe(
          Effect.flatMap((outcome) =>
            Effect.gen(function* () {
              state.send.SetCollectionBusy({ busy: false });
              yield* toasts.show(outcome);
            }),
          ),
        ),
      );
    };

    const openFolderPicker = (): void => {
      state.send.StartMoveToFolder({ draft: currentPlaylist()?.folderId ?? "" });
      void run(
        fetchFailure(() => api.playlistFolders.list({ limit: 200 })).pipe(
          Effect.matchEffect({
            onSuccess: (page) =>
              Effect.sync(() => {
                state.send.LoadedFolderChoices({
                  folders: page.items.map((folder) => ({ id: folder.id, name: folder.name })),
                });
              }),
            onFailure: (error) =>
              Effect.gen(function* () {
                state.send.FailedAction();
                yield* toasts.show({ message: failureMessage(error.code), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const submitRename = (): void => {
      const current = state.value();
      const name = current.renameDraft.trim();
      const existing = currentPlaylist()?.name.trim() ?? "";
      if (current.busy || name.length === 0) return;
      if (name === existing) {
        state.send.CancelRename();
        return;
      }
      state.send.SetBusy({ busy: true });
      void run(
        fetchFailure(() => api.playlists.update(props.playlistId, { name })).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededRename();
                yield* invalidatePlaylist();
                yield* toasts.show({ message: t("playlist.detail.renamed"), tone: "success" });
              }),
            onFailure: (error) =>
              Effect.gen(function* () {
                state.send.FailedAction();
                yield* toasts.show({ message: failureMessage(error.code), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const submitMoveToFolder = (): void => {
      const current = state.value();
      if (current.busy) return;
      const folderId = current.folderDraft === "" ? null : current.folderDraft;
      if ((currentPlaylist()?.folderId ?? null) === folderId) {
        state.send.CancelMoveToFolder();
        return;
      }
      state.send.SetBusy({ busy: true });
      void run(
        fetchFailure(() => api.playlists.update(props.playlistId, { folderId })).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededMoveToFolder();
                yield* invalidatePlaylist();
                yield* toasts.show({
                  message: t("playlist.folder.movedPlaylist"),
                  tone: "success",
                });
              }),
            onFailure: (error) =>
              Effect.gen(function* () {
                state.send.FailedAction();
                yield* toasts.show({ message: failureMessage(error.code), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const confirmFreeze = (): void => {
      if (state.value().busy) return;
      state.send.SetBusy({ busy: true });
      void run(
        fetchFailure(() => api.playlists.freeze(props.playlistId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededConfirm();
                yield* invalidatePlaylist();
                yield* toasts.show({ message: t("playlist.freeze.done"), tone: "success" });
              }),
            onFailure: (error) =>
              Effect.gen(function* () {
                state.send.FailedAction();
                yield* toasts.show({ message: failureMessage(error.code), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const confirmDelete = (): void => {
      if (state.value().busy) return;
      state.send.SetBusy({ busy: true });
      void run(
        fetchFailure(() => api.playlists.remove(props.playlistId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededConfirm();
                yield* reactivity.invalidate([sonarKeys("playlists")]);
                yield* toasts.show({ message: t("playlist.delete.done"), tone: "success" });
                if (Option.isSome(router)) {
                  yield* router.value.navigate(playlistsRoute).pipe(Effect.ignore);
                }
              }),
            onFailure: (error) =>
              Effect.gen(function* () {
                state.send.FailedAction();
                yield* toasts.show({ message: failureMessage(error.code), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const markItem = (trackId: string, origin: "pin" | "exclusion"): void => {
      if (state.value().pendingTrackId !== null) return;
      state.send.StartRowAction({ trackId, removing: false });
      void run(
        fetchFailure(() => api.playlists.addItem(props.playlistId, { trackId, origin })).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.EndRowAction();
                yield* invalidatePlaylist();
                const playlist = currentPlaylist();
                if (playlist !== null) focusPlaylist(playlist);
                yield* toasts.show({
                  message: rowToastMessage(origin),
                  tone: origin === "pin" ? "success" : "neutral",
                });
              }),
            onFailure: (error) =>
              Effect.gen(function* () {
                state.send.FailedAction();
                yield* toasts.show({ message: failureMessage(error.code), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const removeItem = (trackId: string): void => {
      const current = state.value();
      if (current.pendingTrackId !== null || current.orderState !== "ready") return;
      state.send.StartRowAction({ trackId, removing: true });
      void run(
        fetchFailure(() => api.playlists.removeItem(props.playlistId, trackId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.EndRowAction();
                yield* invalidatePlaylist();
                const playlist = currentPlaylist();
                if (playlist !== null) focusPlaylist(playlist);
                yield* toasts.show({
                  message: rowToastMessage("remove"),
                  tone: "neutral",
                  action: {
                    label: t("queue.undo"),
                    onAction: Effect.tryPromise(() =>
                      api.playlists.addItem(props.playlistId, { trackId, origin: "manual" }),
                    ).pipe(Effect.andThen(invalidatePlaylist()), Effect.ignore),
                  },
                });
              }),
            onFailure: (error) =>
              Effect.gen(function* () {
                state.send.FailedAction();
                yield* toasts.show({ message: failureMessage(error.code), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const confirmOrder = (move: typeof PlaylistMove.Type | null): void => {
      void run(
        Effect.gen(function* () {
          if (move !== null) {
            const planned = yield* Effect.option(
              movePosition({ playlistId: props.playlistId, move }),
            );
            if (Option.isNone(planned)) {
              state.send.OrderFailed({
                unconfirmed: false,
                announcement: t("playlist.order.lookahead"),
              });
              return;
            }
            const position = planned.value;
            if (position === null) {
              state.send.OrderFailed({
                unconfirmed: false,
                announcement: t("playlist.order.gap"),
              });
              return;
            }
            const failure = yield* fetchFailure(() =>
              api.playlists.updateItem({
                playlistId: props.playlistId,
                trackId: move.trackId,
                body: { position },
              }),
            ).pipe(Effect.match({ onSuccess: () => null, onFailure: (err) => err }));
            if (failure !== null) {
              const rejected =
                failure.status >= 400 && failure.status < 500 && failure.status !== 408;
              state.send.OrderFailed({
                unconfirmed: !rejected,
                announcement: t(rejected ? "playlist.order.write" : "playlist.order.read"),
              });
              return;
            }
          }
          yield* reactivity.invalidate([sonarKeys("playlist", props.playlistId)]);
          yield* queryClient.fetch(ListPlaylistItems, { playlistId: props.playlistId }).pipe(
            Effect.match({
              onSuccess: (page) => {
                state.send.OrderReady({ announcement: orderAnnouncement(page, move) });
              },
              onFailure: () => {
                state.send.OrderFailed({
                  unconfirmed: true,
                  announcement: t("playlist.order.read"),
                });
              },
            }),
          );
        }),
      );
    };

    const moveItem = (trackId: string, direction: typeof MoveDirection.Type): void => {
      const current = state.value();
      const page = itemsResult();
      if (
        current.orderState !== "ready" ||
        current.pendingTrackId !== null ||
        current.busy ||
        currentPlaylist()?.mode !== "manual" ||
        !AsyncResult.isSuccess(page) ||
        page.waiting
      ) {
        return;
      }
      const move = planPlaylistMove({
        items: visibleItems(page),
        total: page.value.total,
        trackId,
        direction,
      });
      if (move === null) return;
      state.send.StartOrderMove();
      confirmOrder(move);
    };

    const retryOrder = (): void => {
      if (state.value().orderState !== "unconfirmed") return;
      state.send.StartOrderReconcile();
      confirmOrder(null);
    };

    const retryItems = (): void => {
      void run(reactivity.invalidate([sonarKeys("playlist", props.playlistId)]));
    };

    return () => {
      const pResult = playlistResult();
      if (!AsyncResult.isSuccess(pResult)) {
        const failure = Option.getOrNull(AsyncResult.error(pResult));
        if (failure === null) {
          return h.section(
            { class: `playlist-detail ${ui.page}`, "aria-busy": "true" },
            SkeletonRows(6),
          );
        }
        return h.section(
          { class: `playlist-detail ${ui.page}` },
          h.div(
            { class: `empty-state ${ui.emptyState}` },
            h.strong(
              failure.status === 404
                ? t("playlist.detail.notFound")
                : t("playlist.detail.loadFailed"),
            ),
            h.a(
              {
                href: playlistsRoute.href(),
                class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
              },
              t("playlist.detail.back"),
            ),
          ),
        );
      }

      const playlist = pResult.value;
      const ruleDriven = usesRule(playlist);
      const currentItemsResult = itemsResult();
      const currentState = state.value();
      const items = visibleItems(currentItemsResult).filter(
        (item) => item.trackId !== currentState.removingTrackId,
      );
      const rowBusy = currentState.pendingTrackId !== null || currentState.orderState !== "ready";

      const menuItems: ReadonlyArray<{
        readonly value: string;
        readonly label: string;
        readonly disabled?: boolean;
        readonly danger?: boolean;
        readonly onPick: () => void;
      }> = [
        ...(items.length > 0
          ? [
              {
                value: "radio",
                label: t("track.menu.radio"),
                disabled: currentState.collectionBusy,
                onPick: startRadio,
              },
              {
                value: "offline",
                disabled: currentState.collectionBusy,
                label: currentState.collectionBusy
                  ? t("track.toast.collectionOfflineBusy")
                  : t(
                      isCollectionOffline({
                        trackIds: items.map((item) => item.trackId),
                        offlineIds: offlineIds(),
                      })
                        ? "track.menu.removeOffline"
                        : "track.menu.keepOffline",
                    ),
                onPick: toggleOffline,
              },
            ]
          : []),
        {
          value: "rename",
          label: t("playlist.detail.rename"),
          onPick: () => state.send.StartRename({ draft: playlist.name }),
        },
        {
          value: "folder",
          label: t("playlist.folder.move"),
          onPick: openFolderPicker,
        },
        ...(ruleDriven && !playlist.frozen
          ? [
              {
                value: "freeze",
                label: t("playlist.detail.freeze"),
                onPick: () => state.send.OpenConfirm({ kind: "freeze" }),
              },
            ]
          : []),
        {
          value: "delete",
          label: t("playlist.detail.delete"),
          danger: true,
          onPick: () => state.send.OpenConfirm({ kind: "delete" }),
        },
      ];

      const menu = h.div(
        {
          class: `menu-host ${styles.menuHost}`,
          onKeyDown: (event) => {
            if (event.key === "Escape" && state.value().menuOpen) {
              state.send.CloseMenu();
            }
          },
        },
        h.button(
          {
            type: "button",
            "aria-label": t("playlist.detail.more"),
            "aria-haspopup": "menu",
            "aria-expanded": () => (state.value().menuOpen ? "true" : "false"),
            class: `btn btn-secondary btn-icon ${ui.btn} ${ui.btnSecondary} ${ui.btnIcon}`,
            onClick: () => state.send.ToggleMenu(),
          },
          "⋯",
        ),
        Show({
          when: () => state.value().menuOpen,
          children: h.div(
            { class: `menu-popup ${styles.menuPopup}`, role: "menu" },
            ...menuItems.map((item) =>
              h.button(
                {
                  type: "button",
                  role: "menuitem",
                  class: `menu-item ${styles.menuItem}`,
                  "data-tone": item.danger === true ? "danger" : undefined,
                  disabled: item.disabled === true,
                  onClick: item.onPick,
                },
                item.label,
              ),
            ),
          ),
        }),
      );

      const folderForm = h.form(
        {
          class: `inline-form playlist-folder-move ${styles.inlineForm}`,
          onSubmit: (event) => {
            event.preventDefault();
            submitMoveToFolder();
          },
        },
        h.label({ for: folderFieldId }, t("playlist.folder.moveLabel")),
        h.select(
          {
            id: folderFieldId,
            class: `select ${ui.select}`,
            value: () => state.value().folderDraft,
            onChange: (event) =>
              state.send.UpdateFolderDraft({ folderId: event.currentTarget.value }),
            onKeyDown: (event) => {
              if (event.key === "Escape") state.send.CancelMoveToFolder();
            },
          },
          h.option({ value: "" }, t("playlist.folder.none")),
          ...currentState.folderChoices.map((folder) =>
            h.option({ value: folder.id }, folder.name),
          ),
        ),
        h.button(
          {
            type: "submit",
            class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
            disabled: () => state.value().busy,
          },
          t("playlist.folder.moveSave"),
        ),
        h.button(
          {
            type: "button",
            class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
            disabled: () => state.value().busy,
            onClick: () => state.send.CancelMoveToFolder(),
          },
          t("ui.confirm.cancel"),
        ),
      );

      const titleBlock = currentState.renaming
        ? h.form(
            {
              class: `inline-form ${styles.inlineForm}`,
              onSubmit: (event) => {
                event.preventDefault();
                submitRename();
              },
            },
            h.label({ class: "visually-hidden", for: renameFieldId }, t("playlist.detail.rename")),
            h.input({
              id: renameFieldId,
              class: `input ${ui.input}`,
              autocomplete: "off",
              "aria-label": t("playlist.detail.rename"),
              value: () => state.value().renameDraft,
              onInput: (event) => state.send.UpdateRename({ draft: event.currentTarget.value }),
              onKeyDown: (event) => {
                if (event.key === "Escape") state.send.CancelRename();
              },
            }),
            h.button(
              {
                type: "submit",
                class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                disabled: () => state.value().busy || state.value().renameDraft.trim().length === 0,
              },
              t("playlist.detail.renameSave"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                disabled: () => state.value().busy,
                onClick: () => state.send.CancelRename(),
              },
              t("ui.confirm.cancel"),
            ),
          )
        : h.h1({ class: ui.pageTitle }, playlist.name);

      const head = h.header(
        { class: `page-head playlist-head ${styles.head}` },
        CoverArt({
          kind: "playlist",
          id: playlist.id,
          coverId: playlist.coverId,
          title: playlist.name,
          size: "lg",
          smart: ruleDriven,
          priority: "high",
        }),
        h.div(
          { class: `playlist-head-text ${styles.headText}` },
          h.a(
            { href: playlistsRoute.href(), class: `playlist-eyebrow ${ui.link}` },
            t(`playlist.eyebrow.${playlist.mode}`),
          ),
          titleBlock,
          h.p({ class: ui.pageMeta }, metaLine(playlist)),
          currentState.movingToFolder ? folderForm : null,
          playlist.rule !== null
            ? h.p({ class: `mono playlist-rule ${styles.mono} ${ui.muted}` }, playlist.rule)
            : null,
          h.div(
            { class: `page-actions ${ui.pageActions}` },
            h.button(
              {
                type: "button",
                class: `btn btn-primary btn-lg ${ui.btn} ${ui.btnPrimary}`,
                disabled: items.length === 0,
                onClick: () => playAt(0),
              },
              t("playlist.detail.play"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-lg ${ui.btn} ${ui.btnSecondary}`,
                disabled: items.length === 0,
                onClick: playShuffled,
              },
              t("playlist.detail.shuffle"),
            ),
            ShareButton({ kind: "playlist", targetId: playlist.id }),
            menu,
          ),
        ),
      );

      const moveButton = (options: {
        readonly item: PlaylistItem;
        readonly direction: typeof MoveDirection.Type;
        readonly atEdge: boolean;
      }) =>
        h.button(
          {
            type: "button",
            "aria-disabled":
              options.atEdge || rowBusy || currentState.busy || currentItemsResult.waiting
                ? "true"
                : undefined,
            "aria-label": t(`playlist.order.${options.direction}`, {
              title: options.item.track.title,
            }),
            title: t(`playlist.order.${options.direction}`, { title: options.item.track.title }),
            tabindex: options.atEdge ? -1 : undefined,
            class: `btn btn-ghost btn-icon btn-sm playlist-move ${ui.btn} ${ui.btnGhost} ${ui.btnIcon} ${ui.btnSm}`,
            onClick: () => moveItem(options.item.trackId, options.direction),
          },
          h.span({ "aria-hidden": "true" }, options.direction === "up" ? "↑" : "↓"),
        );

      const rowActionButton = (options: {
        readonly label: string;
        readonly aria: string;
        readonly onClick: () => void;
      }) =>
        h.button(
          {
            type: "button",
            class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
            "aria-label": options.aria,
            disabled: rowBusy,
            onClick: options.onClick,
          },
          options.label,
        );

      const rowActions = (item: PlaylistItem, index: number) => {
        const title = item.track.title;
        if (!ruleDriven) {
          return [
            items.length > 1 ? moveButton({ item, direction: "up", atEdge: index === 0 }) : null,
            items.length > 1
              ? moveButton({ item, direction: "down", atEdge: index === items.length - 1 })
              : null,
            rowActionButton({
              label: t("playlist.row.remove"),
              aria: t("playlist.row.removeLabel", { title }),
              onClick: () => removeItem(item.trackId),
            }),
          ];
        }
        if (item.origin === "pin") {
          return [
            rowActionButton({
              label: t("playlist.row.unpin"),
              aria: t("playlist.row.unpinLabel", { title }),
              onClick: () => removeItem(item.trackId),
            }),
          ];
        }
        return [
          rowActionButton({
            label: t("playlist.row.pin"),
            aria: t("playlist.row.pinLabel", { title }),
            onClick: () => markItem(item.trackId, "pin"),
          }),
          rowActionButton({
            label: t("playlist.row.exclude"),
            aria: t("playlist.row.excludeLabel", { title }),
            onClick: () => markItem(item.trackId, "exclusion"),
          }),
        ];
      };

      const rows = items.map((item, position) => {
        const subtitle = subtitleOf(item.track);
        return h.div(
          { class: `row playlist-row ${styles.row}` },
          h.button(
            {
              type: "button",
              class: "playlist-row-cover",
              "aria-label": t("playlist.row.play", { title: item.track.title }),
              onClick: () => playAt(position),
            },
            CoverArt({
              kind: "album",
              id: item.track.albumId,
              coverId: item.track.coverId,
              title: item.track.albumTitle,
              size: "sm",
            }),
          ),
          h.div(
            { class: `title ${styles.titleCol}` },
            h.span({ class: ui.truncate, title: item.track.title }, item.track.title),
            subtitle.length > 0
              ? h.small({ class: `${ui.muted} ${ui.truncate}`, title: subtitle }, subtitle)
              : null,
          ),
          ruleDriven && item.origin === "pin"
            ? h.span({ class: `chip ${ui.badge}`, "data-kind": "gen" }, t("playlist.row.pinned"))
            : null,
          h.span(
            { class: `playlist-row-duration mono ${styles.mono} ${ui.muted}` },
            formatDuration(item.track.durationMs / 1000),
          ),
          h.div(
            { class: `playlist-row-actions ${styles.rowActions}` },
            ...rowActions(item, position),
            DownloadButton({ track: item.track }),
          ),
        );
      });

      const empty = AsyncResult.isSuccess(currentItemsResult) && items.length === 0;
      const retainedOrder = currentState.orderState !== "ready" && items.length > 0;
      const body =
        AsyncResult.isFailure(currentItemsResult) && !retainedOrder
          ? LoadError({
              message: t("playlist.detail.loadFailed"),
              onRetry: retryItems,
            })
          : !AsyncResult.isSuccess(currentItemsResult) && !retainedOrder
            ? SkeletonRows(6)
            : empty
              ? ruleDriven
                ? h.div(
                    { class: `empty-state ${ui.emptyState}` },
                    h.strong(t("playlist.detail.emptyRuleTitle")),
                    h.p(t("playlist.detail.emptyRuleBody")),
                  )
                : h.div(
                    { class: `empty-state ${ui.emptyState}` },
                    h.strong(t("playlist.detail.emptyManualTitle")),
                    h.p(t("playlist.detail.emptyManualBody")),
                    h.a(
                      {
                        href: libraryRoute.href(),
                        class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                      },
                      t("playlist.detail.emptyManualCta"),
                    ),
                  )
              : h.div({ class: `playlist-rows ${ui.stack}` }, ...rows);

      const showRetry =
        currentState.orderState === "unconfirmed" || currentState.orderState === "reconciling";

      return h.section(
        { class: `playlist-detail ${ui.page}`, tabindex: -1 },
        head,
        !ruleDriven
          ? h.p(
              { class: "playlist-order-status", role: "status" },
              () => state.value().orderAnnouncement,
            )
          : null,
        showRetry
          ? h.button(
              {
                type: "button",
                "data-retry-playlist-order": "",
                "aria-disabled": currentState.orderState === "unconfirmed" ? undefined : "true",
                class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                onClick: retryOrder,
              },
              t("playlist.order.retry"),
            )
          : null,
        body,
        Show({
          when: () => state.value().confirm === "freeze",
          children: ConfirmDialog({
            open: true,
            title: t("playlist.freeze.title", { name: playlist.name }),
            message: t("playlist.freeze.description", {
              tracks: countLabel({ count: playlist.itemCount, noun: "tracks" }),
            }),
            confirmLabel: t("playlist.freeze.confirm"),
            danger: true,
            onConfirm: confirmFreeze,
            onCancel: () => state.send.CloseConfirm(),
          }),
        }),
        Show({
          when: () => state.value().confirm === "delete",
          children: ConfirmDialog({
            open: true,
            title: t("playlist.delete.title", { name: playlist.name }),
            message: t("playlist.delete.description"),
            confirmLabel: t("playlist.delete.confirm"),
            danger: true,
            onConfirm: confirmDelete,
            onCancel: () => state.send.CloseConfirm(),
          }),
        }),
      );
    };
  }),
);
