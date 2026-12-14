import { Command, Component, Query, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration } from "../lib/format.ts";
import { ShowToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { CoverArt } from "./cover-art.ts";
import { LoadMoreButton } from "./page-kit.ts";
import { ListPlaylistFolders, planFolderMove } from "./playlist-folders.ts";
import { MoveDirection } from "./playlist-order.ts";
import { ApiFailure, decodeFailure, fetchFailure, RecentPlaylists } from "./queries.ts";
import { Playlist as PlaylistRecord, PlaylistFolder } from "./schemas.ts";

const t = createTranslator("fr");

const nameFieldId = "new-playlist-name";
const nameErrorId = "new-playlist-error";
const folderFieldId = "new-folder-name";
const playlistsPageSize = 50;

const PlaylistPage = Schema.Struct({
  items: Schema.Array(PlaylistRecord),
  total: Schema.Number,
});

export class ListPlaylists extends Query.InfiniteService<ListPlaylists>()(
  "playlists/ListPlaylists",
  {
    args: {},
    page: PlaylistPage,
    items: (page) => page.items,
    key: (item) => item.id,
    error: ApiFailure,
    cursor: Schema.Number,
    next: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0);
      return loaded < lastPage.total && lastPage.items.length > 0
        ? Option.some(loaded)
        : Option.none();
    },
    staleTime: "5 seconds",
  },
) {
  static readonly layer = this.toLayer((_, cursor) =>
    fetchFailure(() =>
      api.playlists.list({
        limit: playlistsPageSize,
        offset: Option.getOrElse(cursor, () => 0),
        sort: "-updatedAt",
      }),
    ).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(PlaylistPage)({ items: page.items, total: page.total }).pipe(
          Effect.mapError(decodeFailure),
        ),
      ),
    ),
  );
}

const FolderOutcome = Schema.Literals(["created", "renamed", "moved", "deleted"]);

export const PlaylistsMessage = UiSchema.TaggedEnum({
  UpdatedName: { name: Schema.String },
  SubmittedCreate: {},
  SucceededCreatePlaylist: { playlistId: Schema.String },
  FailedCreatePlaylist: {},
  ClickedLoadMore: {},
  UpdatedFolderName: { name: Schema.String },
  SubmittedCreateFolder: {},
  ToggledFolder: { folderId: Schema.String },
  StartedRenameFolder: { folderId: Schema.String },
  UpdatedFolderRename: { name: Schema.String },
  SubmittedRenameFolder: {},
  CancelledRenameFolder: {},
  RequestedMoveFolder: { folderId: Schema.String, direction: MoveDirection },
  RequestedDeleteFolder: { folderId: Schema.String },
  ConfirmedDeleteFolder: {},
  CancelledDeleteFolder: {},
  CompletedFolderAction: { outcome: FolderOutcome, announcement: Schema.String },
  FailedFolderAction: {},
});

const PlaylistsModel = Schema.Struct({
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

export class CreatePlaylist extends Command.Service<CreatePlaylist>()("playlists/CreatePlaylist", {
  args: { name: Schema.String },
  success: PlaylistsMessage,
  mode: "queue",
  invalidates: () => [ListPlaylists.entry({}), RecentPlaylists.entry({})],
}) {
  static readonly layer = this.toLayer(({ name }) =>
    Effect.tryPromise(() =>
      api.playlists.create({ name, mode: "manual", rule: null, sortHint: "manual" }),
    ).pipe(
      Effect.match({
        onSuccess: (playlist) =>
          PlaylistsMessage.SucceededCreatePlaylist({ playlistId: playlist.id }),
        onFailure: () => PlaylistsMessage.FailedCreatePlaylist(),
      }),
    ),
  );
}

const folderAction = <Value>(input: {
  readonly task: () => Promise<Value>;
  readonly outcome: typeof FolderOutcome.Type;
  readonly announcement: string;
}) =>
  Effect.tryPromise(input.task).pipe(
    Effect.match({
      onSuccess: () =>
        PlaylistsMessage.CompletedFolderAction({
          outcome: input.outcome,
          announcement: input.announcement,
        }),
      onFailure: () => PlaylistsMessage.FailedFolderAction(),
    }),
  );

const folderEntries = () => [
  ListPlaylistFolders.entry({}),
  ListPlaylists.entry({}),
  RecentPlaylists.entry({}),
];

export class CreateFolder extends Command.Service<CreateFolder>()("playlists/CreateFolder", {
  args: { name: Schema.String },
  success: PlaylistsMessage,
  mode: "queue",
  invalidates: () => [ListPlaylistFolders.entry({})],
}) {
  static readonly layer = this.toLayer(({ name }) =>
    folderAction({
      task: () => api.playlistFolders.create({ name }),
      outcome: "created",
      announcement: t("playlist.folder.created"),
    }),
  );
}

export class RenameFolder extends Command.Service<RenameFolder>()("playlists/RenameFolder", {
  args: { folderId: Schema.String, name: Schema.String },
  success: PlaylistsMessage,
  mode: "queue",
  invalidates: () => [ListPlaylistFolders.entry({})],
}) {
  static readonly layer = this.toLayer(({ folderId, name }) =>
    folderAction({
      task: () => api.playlistFolders.update(folderId, { name }),
      outcome: "renamed",
      announcement: t("playlist.folder.renamed"),
    }),
  );
}

export class MoveFolder extends Command.Service<MoveFolder>()("playlists/MoveFolder", {
  args: { folderId: Schema.String, position: Schema.Number, announcement: Schema.String },
  success: PlaylistsMessage,
  mode: "queue",
  invalidates: () => [ListPlaylistFolders.entry({})],
}) {
  static readonly layer = this.toLayer(({ folderId, position, announcement }) =>
    folderAction({
      task: () => api.playlistFolders.update(folderId, { position }),
      outcome: "moved",
      announcement,
    }),
  );
}

export class DeleteFolder extends Command.Service<DeleteFolder>()("playlists/DeleteFolder", {
  args: { folderId: Schema.String },
  success: PlaylistsMessage,
  mode: "queue",
  invalidates: folderEntries,
}) {
  static readonly layer = this.toLayer(({ folderId }) =>
    folderAction({
      task: () => api.playlistFolders.remove(folderId),
      outcome: "deleted",
      announcement: t("playlist.folder.deleted"),
    }),
  );
}

const PlaylistsPageDef = Html.component({
  name: "PlaylistsPage",
  restore: (model) => ({
    ...model,
    creating: false,
    failed: false,
    renamingFolderId: null,
    folderRenameDraft: "",
    deletingFolderId: null,
    folderBusy: false,
    folderAnnouncement: "",
  }),
  model: PlaylistsModel,
  message: PlaylistsMessage,
  queries: {
    playlists: { query: ListPlaylists, args: () => ({}) },
    folders: { query: ListPlaylistFolders, args: () => ({}) },
  },
});

type PlaylistItem = typeof PlaylistRecord.Type;
type FolderItem = typeof PlaylistFolder.Type;

const foldersOf = <Failure>(
  result: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<FolderItem> }, Failure>,
): ReadonlyArray<FolderItem> => (AsyncResult.isSuccess(result) ? result.value.items : []);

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

const initialModel = {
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
};

export const PlaylistsPage = PlaylistsPageDef.make({
  init: () => initialModel,
  update: {
    UpdatedName: ($, { name }) => $.evolve({ name, failed: false }),
    SubmittedCreate: ($) => {
      const name = $.model.name.trim();
      if (name.length === 0 || $.model.creating) return $.model;
      return $.evolve({ creating: true, failed: false }).run(CreatePlaylist.make({ name }));
    },
    SucceededCreatePlaylist: ($, { playlistId }) =>
      $.evolve({ name: "", creating: false }).run(
        Router.push(AppRoute, AppRoute.Playlist({ params: { playlistId } })).pipe(Command.asNoop),
      ),
    FailedCreatePlaylist: ($) => $.evolve({ creating: false, failed: true }),
    ClickedLoadMore: ($) =>
      AsyncResult.isSuccess($.queries.playlists) &&
      $.queries.playlists.value.more._tag === "Available"
        ? $.loadMore("playlists")
        : $.reset("playlists"),
    UpdatedFolderName: ($, { name }) => $.evolve({ folderName: name }),
    SubmittedCreateFolder: ($) => {
      const name = $.model.folderName.trim();
      if (name.length === 0 || $.model.folderBusy) return $.model;
      return $.evolve({ folderBusy: true }).run(CreateFolder.make({ name }));
    },
    ToggledFolder: ($, { folderId }) =>
      $.evolve({ collapsedFolderIds: toggled($.model.collapsedFolderIds, folderId) }),
    StartedRenameFolder: ($, { folderId }) => {
      const folder = foldersOf($.queries.folders).find((candidate) => candidate.id === folderId);
      if (folder === undefined || $.model.folderBusy) return $.model;
      return $.evolve({ renamingFolderId: folderId, folderRenameDraft: folder.name });
    },
    UpdatedFolderRename: ($, { name }) => $.evolve({ folderRenameDraft: name }),
    CancelledRenameFolder: ($) =>
      $.model.folderBusy ? $.model : $.evolve({ renamingFolderId: null, folderRenameDraft: "" }),
    SubmittedRenameFolder: ($) => {
      const folderId = $.model.renamingFolderId;
      const name = $.model.folderRenameDraft.trim();
      if (folderId === null || name.length === 0 || $.model.folderBusy) return $.model;
      const current = foldersOf($.queries.folders).find((folder) => folder.id === folderId);
      if (current?.name === name)
        return $.evolve({ renamingFolderId: null, folderRenameDraft: "" });
      return $.evolve({ folderBusy: true }).run(RenameFolder.make({ folderId, name }));
    },
    RequestedMoveFolder: ($, { folderId, direction }) => {
      if ($.model.folderBusy || !AsyncResult.isSuccess($.queries.folders)) return $.model;
      const move = planFolderMove({ folders: $.queries.folders.value.items, folderId, direction });
      if (move === "edge") return $.model;
      if (move === "gap") return $.evolve({ folderAnnouncement: t("playlist.folder.gap") });
      return $.evolve({ folderBusy: true, folderAnnouncement: "" }).run(
        MoveFolder.make({
          folderId,
          position: move.position,
          announcement: t("playlist.folder.moved", {
            name: move.name,
            index: move.destination + 1,
          }),
        }),
      );
    },
    RequestedDeleteFolder: ($, { folderId }) =>
      $.model.folderBusy ? $.model : $.evolve({ deletingFolderId: folderId }),
    CancelledDeleteFolder: ($) =>
      $.model.folderBusy ? $.model : $.evolve({ deletingFolderId: null }),
    ConfirmedDeleteFolder: ($) => {
      const folderId = $.model.deletingFolderId;
      if (folderId === null || $.model.folderBusy) return $.model;
      return $.evolve({ folderBusy: true }).run(DeleteFolder.make({ folderId }));
    },
    CompletedFolderAction: ($, { outcome, announcement }) => {
      if (outcome === "moved") {
        return $.evolve({ folderBusy: false, folderAnnouncement: announcement });
      }
      const toast = ShowToast.make({ message: announcement, tone: "success" });
      if (outcome === "created") return $.evolve({ folderBusy: false, folderName: "" }).run(toast);
      if (outcome === "renamed") {
        return $.evolve({ folderBusy: false, renamingFolderId: null, folderRenameDraft: "" }).run(
          toast,
        );
      }
      const deleted = $.model.deletingFolderId;
      return $.evolve({
        folderBusy: false,
        deletingFolderId: null,
        collapsedFolderIds: $.model.collapsedFolderIds.filter((id) => id !== deleted),
      }).run(toast);
    },
    FailedFolderAction: ($) =>
      $.evolve({ folderBusy: false, deletingFolderId: null }).run(
        ShowToast.make({ message: t("playlist.folder.failed"), tone: "danger" }),
      ),
  },
  view: (h, model) => {
    const folders = foldersOf(h.queries.folders);
    const folderIds = new Set(folders.map((folder) => folder.id));

    const createForm = h.form
      .class("inline-form", "create-playlist")
      .on("submit", PlaylistsMessage.SubmittedCreate())
      .children(
        h.label
          .class("visually-hidden")
          .attr("for", nameFieldId)
          .children(t("playlist.list.nameLabel")),
        h.input
          .class("input")
          .attrs({
            id: nameFieldId,
            placeholder: t("playlist.list.namePlaceholder"),
            autocomplete: "off",
            "aria-invalid": model.failed ? "true" : undefined,
            "aria-describedby": model.failed ? nameErrorId : undefined,
          })
          .value(model.name)
          .on("input", ({ value }) => PlaylistsMessage.UpdatedName({ name: value })),
        h.button
          .attr("type", "submit")
          .class("btn btn-primary")
          .disabled(model.creating || model.name.trim().length === 0)
          .children(model.creating ? t("playlist.list.creating") : t("playlist.list.submit")),
      );

    const folderForm = h.form
      .class("inline-form", "create-playlist")
      .on("submit", PlaylistsMessage.SubmittedCreateFolder())
      .children(
        h.label
          .class("visually-hidden")
          .attr("for", folderFieldId)
          .children(t("playlist.folder.nameLabel")),
        h.input
          .class("input")
          .attrs({
            id: folderFieldId,
            placeholder: t("playlist.folder.namePlaceholder"),
            autocomplete: "off",
          })
          .value(model.folderName)
          .on("input", ({ value }) => PlaylistsMessage.UpdatedFolderName({ name: value })),
        h.button
          .attr("type", "submit")
          .class("btn btn-secondary")
          .disabled(model.folderBusy || model.folderName.trim().length === 0)
          .children(t("playlist.folder.create")),
      );

    const card = (playlist: PlaylistItem) =>
      h.a
        .key(playlist.id)
        .attr("href", `/playlists/${playlist.id}`)
        .class("card", "playlist-card")
        .children(
          CoverArt(h, {
            kind: "playlist",
            id: playlist.id,
            coverId: playlist.coverId,
            title: playlist.name,
            size: "md",
            smart: playlist.mode !== "manual",
          }),
          h.span.class("card-title").children(playlist.name),
          h.small(metaOf(playlist)),
        );

    const folderSection = (input: {
      readonly folder: FolderItem;
      readonly index: number;
      readonly playlists: ReadonlyArray<PlaylistItem>;
    }) => {
      const folder = input.folder;
      const contentId = `playlist-folder-${folder.id}`;
      const expanded = !model.collapsedFolderIds.includes(folder.id);
      const renaming = model.renamingFolderId === folder.id;
      const renameFieldId = `playlist-folder-rename-${folder.id}`;
      const title = renaming
        ? h.form
            .class("inline-form", "playlist-folder-rename")
            .on("submit", PlaylistsMessage.SubmittedRenameFolder())
            .children(
              h.label
                .class("visually-hidden")
                .attr("for", renameFieldId)
                .children(t("playlist.folder.renameLabel")),
              h.input
                .class("input")
                .attrs({ id: renameFieldId, autocomplete: "off" })
                .value(model.folderRenameDraft)
                .on("input", ({ value }) => PlaylistsMessage.UpdatedFolderRename({ name: value }))
                .on("keydown", ({ key }) =>
                  key === "Escape" ? PlaylistsMessage.CancelledRenameFolder() : undefined,
                ),
              h.button
                .attr("type", "submit")
                .class("btn btn-primary btn-sm")
                .disabled(model.folderBusy || model.folderRenameDraft.trim().length === 0)
                .children(t("playlist.folder.renameSave")),
              h.button
                .attr("type", "button")
                .class("btn btn-ghost btn-sm")
                .disabled(model.folderBusy)
                .on("click", PlaylistsMessage.CancelledRenameFolder())
                .children(t("ui.confirm.cancel")),
            )
        : h.h2.class("playlist-folder-title").children(
            h.button
              .attrs({
                type: "button",
                "aria-expanded": expanded ? "true" : "false",
                "aria-controls": contentId,
                title: t("playlist.folder.toggle", { name: folder.name }),
              })
              .class("playlist-folder-toggle")
              .on("click", PlaylistsMessage.ToggledFolder({ folderId: folder.id }))
              .children(
                h.span
                  .class("playlist-folder-chevron")
                  .attr("aria-hidden", "true")
                  .children(expanded ? "▾" : "▸"),
                h.span.class("playlist-folder-name").children(folder.name),
                h.small.children(countLabel({ count: folder.playlistCount, noun: "playlists" })),
              ),
          );
      const action = (options: {
        readonly label: string;
        readonly glyph: string;
        readonly disabled: boolean;
        readonly message: typeof PlaylistsMessage.Type;
        readonly danger?: boolean;
      }) =>
        h.button
          .attrs({
            type: "button",
            "aria-label": options.label,
            title: options.label,
            "data-tone": options.danger === true ? "danger" : undefined,
          })
          .class("btn btn-ghost btn-sm btn-icon")
          .disabled(options.disabled || model.folderBusy)
          .on("click", options.message)
          .children(options.glyph);
      const missing = folder.playlistCount - input.playlists.length;
      return h.section
        .key(folder.id)
        .class("playlist-folder")
        .attr("aria-label", folder.name)
        .children(
          h.div.class("playlist-folder-head").children(
            title,
            h.div.class("playlist-folder-actions").children(
              action({
                label: t("playlist.folder.up", { name: folder.name }),
                glyph: "↑",
                disabled: input.index === 0,
                message: PlaylistsMessage.RequestedMoveFolder({
                  folderId: folder.id,
                  direction: "up",
                }),
              }),
              action({
                label: t("playlist.folder.down", { name: folder.name }),
                glyph: "↓",
                disabled: input.index === folders.length - 1,
                message: PlaylistsMessage.RequestedMoveFolder({
                  folderId: folder.id,
                  direction: "down",
                }),
              }),
              action({
                label: t("playlist.folder.rename", { name: folder.name }),
                glyph: "✎",
                disabled: renaming,
                message: PlaylistsMessage.StartedRenameFolder({ folderId: folder.id }),
              }),
              action({
                label: t("playlist.folder.delete", { name: folder.name }),
                glyph: "✕",
                disabled: false,
                danger: true,
                message: PlaylistsMessage.RequestedDeleteFolder({ folderId: folder.id }),
              }),
            ),
          ),
          h.div
            .class("playlist-folder-content")
            .attrs({ id: contentId, hidden: expanded ? undefined : "" })
            .children(
              input.playlists.length > 0 &&
                h.div.class("grid", "playlist-grid").children(input.playlists.map(card)),
              folder.playlistCount === 0 && h.p.class("muted").children(t("playlist.folder.empty")),
              missing > 0 && h.p.class("muted").children(t("playlist.folder.notLoaded")),
            ),
        );
    };

    const list = AsyncResult.match(h.queries.playlists, {
      onInitial: () =>
        h.div
          .class("grid", "playlist-grid")
          .attr("aria-busy", "true")
          .children(
            Array.from({ length: 6 }, () =>
              h.div
                .class("card")
                .children(
                  h.div.class("skeleton", "skeleton-tile"),
                  h.div.class("skeleton", "skeleton-text").style({ width: "70%" }),
                ),
            ),
          ),
      onFailure: () => h.div.class("empty-state").children(h.strong(t("playlist.list.loadFailed"))),
      onSuccess: ({ value }) => {
        if (value.items.length === 0 && folders.length === 0) {
          return h.div
            .class("empty-state")
            .children(
              h.strong(t("playlist.list.emptyTitle")),
              h.p(t("playlist.list.emptyBody")),
              h.label
                .class("btn btn-primary")
                .attr("for", nameFieldId)
                .children(t("playlist.create")),
            );
        }
        const rootPlaylists = value.items.filter(
          (playlist) =>
            playlist.folderId === undefined ||
            playlist.folderId === null ||
            !folderIds.has(playlist.folderId),
        );
        return [
          ...folders.map((folder, index) =>
            folderSection({
              folder,
              index,
              playlists: value.items.filter((playlist) => playlist.folderId === folder.id),
            }),
          ),
          folders.length > 0 &&
            rootPlaylists.length > 0 &&
            h.h2.class("playlist-folder-root").children(t("playlist.folder.root")),
          rootPlaylists.length > 0 &&
            h.div.class("grid", "playlist-grid").children(rootPlaylists.map(card)),
          LoadMoreButton(h, {
            loaded: value.items.length,
            total: value.pages[0]?.total ?? value.items.length,
            more: value.more._tag,
            onLoadMore: PlaylistsMessage.ClickedLoadMore(),
          }),
        ];
      },
    });

    const deleting = folders.find((folder) => folder.id === model.deletingFolderId);

    return h.section.class("playlists-page").children(
      h.header
        .class("page-head")
        .children(
          h.div.children(h.h1(t("playlist.list.title")), h.p(t("playlist.list.subtitle"))),
          h.div.class("page-actions").children(createForm, folderForm),
        ),
      model.failed &&
        h.p
          .class("field-error")
          .attrs({ id: nameErrorId, role: "alert" })
          .children(t("playlist.list.createFailed")),
      list,
      h.p
        .class("visually-hidden")
        .attrs({ role: "status", "aria-live": "polite" })
        .children(model.folderAnnouncement),
      ConfirmDialog(h, {
        key: "delete-playlist-folder",
        open: deleting !== undefined,
        title: t("playlist.folder.deleteTitle", { name: deleting?.name ?? "" }),
        description: t("playlist.folder.deleteDescription"),
        confirmLabel: t("playlist.folder.deleteConfirm"),
        tone: "danger",
        onConfirm: PlaylistsMessage.ConfirmedDeleteFolder(),
        onCancel: PlaylistsMessage.CancelledDeleteFolder(),
      }),
    );
  },
}).pipe(
  Component.provide(
    Layer.mergeAll(
      ListPlaylists.layer,
      ListPlaylistFolders.layer,
      CreatePlaylist.layer,
      CreateFolder.layer,
      RenameFolder.layer,
      MoveFolder.layer,
      DeleteFolder.layer,
    ),
  ),
);
