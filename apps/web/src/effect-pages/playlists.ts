import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed } from "sigil/signal";
import { playlistRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration } from "../lib/format.ts";
import { Toasts } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { CoverArt } from "./cover-art.ts";
import { LoadMoreButton, SkeletonTiles, ui } from "./page-kit.ts";
import { ListPlaylistFolders, planFolderMove } from "./playlist-folders.ts";
import type { MoveDirection } from "./playlist-order.ts";
import { decodeFailure, fetchFailure, sonarKeys } from "./queries.ts";
import { Playlist as PlaylistRecord, PlaylistFolder } from "./schemas.ts";

const t = createTranslator("fr");

const nameFieldId = "new-playlist-name";
const nameErrorId = "new-playlist-error";
const folderFieldId = "new-folder-name";
const playlistsPageSize = 50;

const styles = {
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  card: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    padding: "2",
    borderRadius: "md",
    textDecoration: "none",
    color: "fg",
    _hover: { backgroundColor: "surface2" },
  }),
  cardTitle: css.class({
    fontWeight: "medium",
    fontSize: "sm",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  folder: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  folderHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
  }),
  folderTitle: css.class({
    margin: "0",
    fontSize: "md",
    fontWeight: "semibold",
  }),
  folderToggle: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "2",
    backgroundColor: "transparent",
    borderWidth: "0",
    padding: "0",
    color: "fg",
    fontSize: "md",
    fontWeight: "semibold",
    cursor: "pointer",
  }),
  folderActions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1",
  }),
};

const PlaylistPage = Schema.Struct({
  items: Schema.Array(PlaylistRecord),
  total: Schema.Number,
});

export const ListPlaylists = Query.make({
  name: "playlists/ListPlaylists",
  arg: Schema.Struct({ limit: Schema.Number }),
  lookup: ({ limit }) =>
    fetchFailure(() =>
      api.playlists.list({
        limit,
        offset: 0,
        sort: "-updatedAt",
      }),
    ).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(PlaylistPage)({ items: page.items, total: page.total }).pipe(
          Effect.mapError(decodeFailure),
        ),
      ),
    ),
  keys: () => [sonarKeys("playlists")],
  staleTime: 5_000,
});

type PlaylistItem = typeof PlaylistRecord.Type;
type FolderItem = typeof PlaylistFolder.Type;

const metaOf = (playlist: PlaylistItem): string =>
  [
    playlist.itemCount === 0
      ? t("playlist.list.empty")
      : countLabel({ count: playlist.itemCount, noun: "tracks" }),
    playlist.itemCount === 0 ? null : formatTotalDuration(playlist.durationMs / 1000),
    t(`playlist.modeLower.${playlist.mode}`),
  ]
    .filter((part) => part !== null)
    .join(" · ");

const toggled = (ids: ReadonlyArray<string>, id: string): ReadonlyArray<string> =>
  ids.includes(id) ? ids.filter((candidate) => candidate !== id) : [...ids, id];

const PlaylistsState = Schema.Struct({
  limit: Schema.Number,
  name: Schema.String,
  creating: Schema.Boolean,
  failed: Schema.Boolean,
  folderName: Schema.String,
  collapsedFolderIds: Schema.Array(Schema.String),
  renamingFolderId: Schema.NullOr(Schema.String),
  folderRenameDraft: Schema.String,
  deletingFolderId: Schema.NullOr(Schema.String),
  folderBusy: Schema.Boolean,
  folderAnnouncement: Schema.String,
});

const playlistsMachine = valueMachine({
  name: "playlists-page",
  schema: PlaylistsState,
  initial: {
    limit: playlistsPageSize,
    name: "",
    creating: false,
    failed: false,
    folderName: "",
    collapsedFolderIds: [],
    renamingFolderId: null,
    folderRenameDraft: "",
    deletingFolderId: null,
    folderBusy: false,
    folderAnnouncement: "",
  },
  events: {
    LoadMore: {},
    UpdatedName: { name: Schema.String },
    StartedCreate: {},
    SucceededCreate: {},
    FailedCreate: {},
    UpdatedFolderName: { name: Schema.String },
    ToggledFolder: { folderId: Schema.String },
    StartedRenameFolder: { folderId: Schema.String, currentName: Schema.String },
    UpdatedFolderRename: { name: Schema.String },
    CancelledRenameFolder: {},
    RequestedDeleteFolder: { folderId: Schema.String },
    CancelledDeleteFolder: {},
    StartedFolderBusy: {},
    SetAnnouncement: { announcement: Schema.String },
    CompletedFolderCreated: {},
    CompletedFolderRenamed: {},
    CompletedFolderMoved: { announcement: Schema.String },
    CompletedFolderDeleted: { folderId: Schema.String },
    FailedFolderAction: {},
  },
  on: {
    LoadMore: (state) => ({ ...state, limit: state.limit + playlistsPageSize }),
    UpdatedName: (state, { name }) => ({ ...state, name, failed: false }),
    StartedCreate: (state) => ({ ...state, creating: true, failed: false }),
    SucceededCreate: (state) => ({ ...state, name: "", creating: false, failed: false }),
    FailedCreate: (state) => ({ ...state, creating: false, failed: true }),
    UpdatedFolderName: (state, { name }) => ({ ...state, folderName: name }),
    ToggledFolder: (state, { folderId }) => ({
      ...state,
      collapsedFolderIds: toggled(state.collapsedFolderIds, folderId),
    }),
    StartedRenameFolder: (state, { folderId, currentName }) => ({
      ...state,
      renamingFolderId: folderId,
      folderRenameDraft: currentName,
    }),
    UpdatedFolderRename: (state, { name }) => ({ ...state, folderRenameDraft: name }),
    CancelledRenameFolder: (state) =>
      state.folderBusy ? state : { ...state, renamingFolderId: null, folderRenameDraft: "" },
    RequestedDeleteFolder: (state, { folderId }) =>
      state.folderBusy ? state : { ...state, deletingFolderId: folderId },
    CancelledDeleteFolder: (state) =>
      state.folderBusy ? state : { ...state, deletingFolderId: null },
    StartedFolderBusy: (state) => ({ ...state, folderBusy: true, folderAnnouncement: "" }),
    SetAnnouncement: (state, { announcement }) => ({ ...state, folderAnnouncement: announcement }),
    CompletedFolderCreated: (state) => ({ ...state, folderBusy: false, folderName: "" }),
    CompletedFolderRenamed: (state) => ({
      ...state,
      folderBusy: false,
      renamingFolderId: null,
      folderRenameDraft: "",
    }),
    CompletedFolderMoved: (state, { announcement }) => ({
      ...state,
      folderBusy: false,
      folderAnnouncement: announcement,
    }),
    CompletedFolderDeleted: (state, { folderId }) => ({
      ...state,
      folderBusy: false,
      deletingFolderId: null,
      collapsedFolderIds: state.collapsedFolderIds.filter((id) => id !== folderId),
    }),
    FailedFolderAction: (state) => ({ ...state, folderBusy: false, deletingFolderId: null }),
  },
});

export const PlaylistsPage = component(() =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const toasts = yield* Toasts;
    const router = yield* Effect.serviceOption(Router);
    const run = yield* FiberSet.makeRuntime();
    const state = yield* useMachine(playlistsMachine);

    const playlistsResult = yield* ListPlaylists.use(() => ({ limit: state.value().limit }));
    const foldersResult = yield* ListPlaylistFolders.use(() => ({}));

    const folders = computed((): ReadonlyArray<FolderItem> => {
      const current = foldersResult();
      return AsyncResult.isSuccess(current) ? current.value.items : [];
    });

    const deletingFolder = computed(() => {
      const id = state.value().deletingFolderId;
      if (id === null) return undefined;
      return folders().find((folder) => folder.id === id);
    });

    const submitCreatePlaylist = (): void => {
      const current = state.value();
      const name = current.name.trim();
      if (name.length === 0 || current.creating) return;
      state.send.StartedCreate();
      void run(
        Effect.tryPromise(() =>
          api.playlists.create({ name, mode: "manual", rule: null, sortHint: "manual" }),
        ).pipe(
          Effect.matchEffect({
            onSuccess: (playlist) =>
              Effect.gen(function* () {
                state.send.SucceededCreate();
                yield* reactivity.invalidate([sonarKeys("playlists")]);
                if (Option.isSome(router)) {
                  yield* router.value
                    .navigate(playlistRoute, { params: { playlistId: playlist.id } })
                    .pipe(Effect.ignore);
                }
              }),
            onFailure: () =>
              Effect.sync(() => {
                state.send.FailedCreate();
              }),
          }),
        ),
      );
    };

    const submitCreateFolder = (): void => {
      const current = state.value();
      const name = current.folderName.trim();
      if (name.length === 0 || current.folderBusy) return;
      state.send.StartedFolderBusy();
      void run(
        Effect.tryPromise(() => api.playlistFolders.create({ name })).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.CompletedFolderCreated();
                yield* reactivity.invalidate([sonarKeys("playlists")]);
                yield* toasts.show({ message: t("playlist.folder.created"), tone: "success" });
              }),
            onFailure: () =>
              Effect.gen(function* () {
                state.send.FailedFolderAction();
                yield* toasts.show({ message: t("playlist.folder.failed"), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const submitRenameFolder = (): void => {
      const current = state.value();
      const folderId = current.renamingFolderId;
      const name = current.folderRenameDraft.trim();
      if (folderId === null || name.length === 0 || current.folderBusy) return;
      const existing = folders().find((folder) => folder.id === folderId);
      if (existing?.name === name) {
        state.send.CancelledRenameFolder();
        return;
      }
      state.send.StartedFolderBusy();
      void run(
        Effect.tryPromise(() => api.playlistFolders.update(folderId, { name })).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.CompletedFolderRenamed();
                yield* reactivity.invalidate([sonarKeys("playlists")]);
                yield* toasts.show({ message: t("playlist.folder.renamed"), tone: "success" });
              }),
            onFailure: () =>
              Effect.gen(function* () {
                state.send.FailedFolderAction();
                yield* toasts.show({ message: t("playlist.folder.failed"), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const moveFolder = (folderId: string, direction: typeof MoveDirection.Type): void => {
      if (state.value().folderBusy) return;
      const currentFolders = foldersResult();
      if (!AsyncResult.isSuccess(currentFolders)) return;
      const move = planFolderMove({
        folders: currentFolders.value.items,
        folderId,
        direction,
      });
      if (move === "edge") return;
      if (move === "gap") {
        state.send.SetAnnouncement({ announcement: t("playlist.folder.gap") });
        return;
      }
      const announcement = t("playlist.folder.moved", {
        name: move.name,
        index: move.destination + 1,
      });
      state.send.StartedFolderBusy();
      void run(
        Effect.tryPromise(() =>
          api.playlistFolders.update(folderId, { position: move.position }),
        ).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.CompletedFolderMoved({ announcement });
                yield* reactivity.invalidate([sonarKeys("playlists")]);
              }),
            onFailure: () =>
              Effect.gen(function* () {
                state.send.FailedFolderAction();
                yield* toasts.show({ message: t("playlist.folder.failed"), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const confirmDeleteFolder = (): void => {
      const current = state.value();
      const folderId = current.deletingFolderId;
      if (folderId === null || current.folderBusy) return;
      state.send.StartedFolderBusy();
      void run(
        Effect.tryPromise(() => api.playlistFolders.remove(folderId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.CompletedFolderDeleted({ folderId });
                yield* reactivity.invalidate([sonarKeys("playlists")]);
                yield* toasts.show({ message: t("playlist.folder.deleted"), tone: "success" });
              }),
            onFailure: () =>
              Effect.gen(function* () {
                state.send.FailedFolderAction();
                yield* toasts.show({ message: t("playlist.folder.failed"), tone: "danger" });
              }),
          }),
        ),
      );
    };

    const createForm = h.form(
      {
        class: `inline-form create-playlist ${styles.inlineForm}`,
        onSubmit: (event) => {
          event.preventDefault();
          submitCreatePlaylist();
        },
      },
      h.label({ class: "visually-hidden", for: nameFieldId }, t("playlist.list.nameLabel")),
      h.input({
        id: nameFieldId,
        class: `input ${ui.input}`,
        placeholder: t("playlist.list.namePlaceholder"),
        autocomplete: "off",
        "aria-invalid": () => (state.value().failed ? "true" : undefined),
        "aria-describedby": () => (state.value().failed ? nameErrorId : undefined),
        value: () => state.value().name,
        onInput: (event) => state.send.UpdatedName({ name: event.currentTarget.value }),
      }),
      h.button(
        {
          type: "submit",
          class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
          disabled: () => state.value().creating || state.value().name.trim().length === 0,
        },
        () => (state.value().creating ? t("playlist.list.creating") : t("playlist.list.submit")),
      ),
    );

    const folderForm = h.form(
      {
        class: `inline-form create-playlist ${styles.inlineForm}`,
        onSubmit: (event) => {
          event.preventDefault();
          submitCreateFolder();
        },
      },
      h.label({ class: "visually-hidden", for: folderFieldId }, t("playlist.folder.nameLabel")),
      h.input({
        id: folderFieldId,
        class: `input ${ui.input}`,
        placeholder: t("playlist.folder.namePlaceholder"),
        autocomplete: "off",
        value: () => state.value().folderName,
        onInput: (event) => state.send.UpdatedFolderName({ name: event.currentTarget.value }),
      }),
      h.button(
        {
          type: "submit",
          class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
          disabled: () => state.value().folderBusy || state.value().folderName.trim().length === 0,
        },
        t("playlist.folder.create"),
      ),
    );

    const card = (playlist: PlaylistItem) =>
      h.a(
        {
          href: playlistRoute.href({ params: { playlistId: playlist.id } }),
          class: `card playlist-card ${styles.card}`,
        },
        CoverArt({
          kind: "playlist",
          id: playlist.id,
          coverId: playlist.coverId,
          title: playlist.name,
          size: "md",
          smart: playlist.mode !== "manual",
        }),
        h.span({ class: `card-title ${styles.cardTitle}` }, playlist.name),
        h.small({ class: ui.muted }, metaOf(playlist)),
      );

    const folderSection = (input: {
      readonly folder: FolderItem;
      readonly index: number;
      readonly totalFolders: number;
      readonly playlists: ReadonlyArray<PlaylistItem>;
    }) => {
      const folder = input.folder;
      const contentId = `playlist-folder-${folder.id}`;
      const expanded = () => !state.value().collapsedFolderIds.includes(folder.id);
      const renaming = () => state.value().renamingFolderId === folder.id;
      const renameFieldId = `playlist-folder-rename-${folder.id}`;
      const missing = folder.playlistCount - input.playlists.length;

      const actionBtn = (options: {
        readonly label: string;
        readonly glyph: string;
        readonly disabled: () => boolean;
        readonly onClick: () => void;
        readonly danger?: boolean;
      }) =>
        h.button(
          {
            type: "button",
            "aria-label": options.label,
            title: options.label,
            "data-tone": options.danger === true ? "danger" : undefined,
            class: `btn btn-ghost btn-sm btn-icon ${ui.btn} ${ui.btnGhost} ${ui.btnSm} ${ui.btnIcon}`,
            disabled: () => options.disabled() || state.value().folderBusy,
            onClick: options.onClick,
          },
          options.glyph,
        );

      return h.section(
        { class: `playlist-folder ${styles.folder}`, "aria-label": folder.name },
        h.div(
          { class: `playlist-folder-head ${styles.folderHead}` },
          Show({
            when: renaming,
            fallback: h.h2(
              { class: `playlist-folder-title ${styles.folderTitle}` },
              h.button(
                {
                  type: "button",
                  "aria-expanded": () => (expanded() ? "true" : "false"),
                  "aria-controls": contentId,
                  title: t("playlist.folder.toggle", { name: folder.name }),
                  class: `playlist-folder-toggle ${styles.folderToggle}`,
                  onClick: () => state.send.ToggledFolder({ folderId: folder.id }),
                },
                h.span({ class: "playlist-folder-chevron", "aria-hidden": "true" }, () =>
                  expanded() ? "▾" : "▸",
                ),
                h.span({ class: "playlist-folder-name" }, folder.name),
                h.small(
                  { class: ui.muted },
                  countLabel({ count: folder.playlistCount, noun: "playlists" }),
                ),
              ),
            ),
            children: h.form(
              {
                class: `inline-form playlist-folder-rename ${styles.inlineForm}`,
                onSubmit: (event) => {
                  event.preventDefault();
                  submitRenameFolder();
                },
              },
              h.label(
                { class: "visually-hidden", for: renameFieldId },
                t("playlist.folder.renameLabel"),
              ),
              h.input({
                id: renameFieldId,
                class: `input ${ui.input}`,
                autocomplete: "off",
                value: () => state.value().folderRenameDraft,
                onInput: (event) =>
                  state.send.UpdatedFolderRename({ name: event.currentTarget.value }),
                onKeyDown: (event) => {
                  if (event.key === "Escape") state.send.CancelledRenameFolder();
                },
              }),
              h.button(
                {
                  type: "submit",
                  class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                  disabled: () =>
                    state.value().folderBusy || state.value().folderRenameDraft.trim().length === 0,
                },
                t("playlist.folder.renameSave"),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                  disabled: () => state.value().folderBusy,
                  onClick: () => state.send.CancelledRenameFolder(),
                },
                t("ui.confirm.cancel"),
              ),
            ),
          }),
          h.div(
            { class: `playlist-folder-actions ${styles.folderActions}` },
            actionBtn({
              label: t("playlist.folder.up", { name: folder.name }),
              glyph: "↑",
              disabled: () => input.index === 0,
              onClick: () => moveFolder(folder.id, "up"),
            }),
            actionBtn({
              label: t("playlist.folder.down", { name: folder.name }),
              glyph: "↓",
              disabled: () => input.index === input.totalFolders - 1,
              onClick: () => moveFolder(folder.id, "down"),
            }),
            actionBtn({
              label: t("playlist.folder.rename", { name: folder.name }),
              glyph: "✎",
              disabled: renaming,
              onClick: () =>
                state.send.StartedRenameFolder({ folderId: folder.id, currentName: folder.name }),
            }),
            actionBtn({
              label: t("playlist.folder.delete", { name: folder.name }),
              glyph: "✕",
              disabled: () => false,
              danger: true,
              onClick: () => state.send.RequestedDeleteFolder({ folderId: folder.id }),
            }),
          ),
        ),
        h.div(
          {
            id: contentId,
            class: "playlist-folder-content",
            hidden: () => !expanded(),
          },
          input.playlists.length > 0
            ? h.div(
                { class: `grid playlist-grid ${ui.grid} ${ui.tileGrid}` },
                ...input.playlists.map(card),
              )
            : null,
          folder.playlistCount === 0
            ? h.p({ class: `muted ${ui.muted}` }, t("playlist.folder.empty"))
            : null,
          missing > 0 ? h.p({ class: `muted ${ui.muted}` }, t("playlist.folder.notLoaded")) : null,
        ),
      );
    };

    const listView = () => {
      const current = playlistsResult();
      const currentFolders = folders();
      const folderIds = new Set(currentFolders.map((folder) => folder.id));

      return AsyncResult.match(current, {
        onInitial: () => h.div({ "aria-busy": "true" }, SkeletonTiles(6)),
        onFailure: () =>
          h.div({ class: `empty-state ${ui.emptyState}` }, h.strong(t("playlist.list.loadFailed"))),
        onSuccess: ({ value, waiting }) => {
          if (value.items.length === 0 && currentFolders.length === 0) {
            return h.div(
              { class: `empty-state ${ui.emptyState}` },
              h.strong(t("playlist.list.emptyTitle")),
              h.p(t("playlist.list.emptyBody")),
              h.label(
                { class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`, for: nameFieldId },
                t("playlist.create"),
              ),
            );
          }
          const rootPlaylists = value.items.filter(
            (playlist) =>
              playlist.folderId === undefined ||
              playlist.folderId === null ||
              !folderIds.has(playlist.folderId),
          );
          return h.div(
            { class: ui.section },
            ...currentFolders.map((folder, index) =>
              folderSection({
                folder,
                index,
                totalFolders: currentFolders.length,
                playlists: value.items.filter((playlist) => playlist.folderId === folder.id),
              }),
            ),
            currentFolders.length > 0 && rootPlaylists.length > 0
              ? h.h2(
                  { class: `playlist-folder-root ${ui.sectionTitle}` },
                  t("playlist.folder.root"),
                )
              : null,
            rootPlaylists.length > 0
              ? h.div(
                  { class: `grid playlist-grid ${ui.grid} ${ui.tileGrid}` },
                  ...rootPlaylists.map(card),
                )
              : null,
            LoadMoreButton({
              loaded: () => value.items.length,
              total: () => value.total,
              loading: () => waiting,
              onLoadMore: () => state.send.LoadMore(),
            }),
          );
        },
      });
    };

    return h.section(
      { class: `playlists-page ${ui.page}` },
      h.header(
        { class: `page-head ${ui.pageHead}` },
        h.div(
          h.h1({ class: ui.pageTitle }, t("playlist.list.title")),
          h.p({ class: ui.pageMeta }, t("playlist.list.subtitle")),
        ),
        h.div({ class: `page-actions ${ui.pageActions}` }, createForm, folderForm),
      ),
      Show({
        when: () => state.value().failed,
        children: h.p(
          { id: nameErrorId, class: `field-error ${ui.error}`, role: "alert" },
          t("playlist.list.createFailed"),
        ),
      }),
      listView,
      h.p(
        { class: "visually-hidden", role: "status", "aria-live": "polite" },
        () => state.value().folderAnnouncement,
      ),
      Show({
        when: deletingFolder,
        children: (folder) =>
          ConfirmDialog({
            open: true,
            title: t("playlist.folder.deleteTitle", { name: folder().name }),
            message: t("playlist.folder.deleteDescription"),
            confirmLabel: t("playlist.folder.deleteConfirm"),
            danger: true,
            onConfirm: confirmDeleteFolder,
            onCancel: () => state.send.CancelledDeleteFolder(),
          }),
      }),
    );
  }),
);
