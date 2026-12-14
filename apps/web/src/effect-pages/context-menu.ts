import { Command, Component, Router, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema, Stream } from "effect";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { CompactTrackSchema } from "../lib/compact-track.ts";
import {
  closeContextMenu,
  contextMenu,
  ContextMenuRequest,
  type ContextMenuTarget,
} from "../lib/context-menu.ts";
import { enqueue, enqueueNext, playQueue } from "../lib/player.ts";
import { ShowToast } from "../lib/toast.ts";
import { albumHref, artistHref } from "./album-tile.ts";
import { PlayAlbum } from "./play-album.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import { TagEditor } from "./tag-editor.ts";

const t = createTranslator("fr");

const TagTarget = Schema.Struct({
  type: Schema.Literals(["track", "album"]),
  id: Schema.String,
  title: Schema.String,
});

const PlaylistTarget = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
});

export const ContextMenuMessage = UiSchema.TaggedEnum({
  ChangedRequest: { request: Schema.NullOr(ContextMenuRequest) },
  Dismissed: {},
  ClickedPlayTrack: {},
  ClickedPlayNext: {},
  ClickedEnqueue: {},
  ClickedPlayAlbum: {},
  ClickedAddToPlaylist: {},
  ClickedTag: {},
  ClickedShare: {},
  ClickedGoAlbum: {},
  ClickedGoArtist: {},
  ClosedTagEditor: {},
  ClosedPlaylistPicker: {},
  SucceededShare: { url: Schema.String },
  FailedShare: {},
  FailedPlayAlbum: { title: Schema.String },
});

const ContextMenuModel = Schema.Struct({
  request: Schema.NullOr(ContextMenuRequest),
  tagging: Schema.NullOr(TagTarget),
  playlisting: Schema.NullOr(PlaylistTarget),
});

export class PlayTrackNow extends Command.Service<PlayTrackNow>()("contextMenu/PlayTrackNow", {
  args: { track: CompactTrackSchema },
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ track }) =>
    Effect.sync(() => {
      playQueue({ tracks: [track], start: 0 });
    }),
  );
}

export class QueueTrack extends Command.Service<QueueTrack>()("contextMenu/QueueTrack", {
  args: { track: CompactTrackSchema, mode: Schema.Literals(["next", "end"]) },
  mode: "queue",
}) {
  static readonly layer = this.toLayer(({ track, mode }) =>
    Effect.sync(() => {
      if (mode === "next") enqueueNext(track);
      else enqueue(track);
    }),
  );
}

export class ShareContextTarget extends Command.Service<ShareContextTarget>()(
  "contextMenu/ShareTarget",
  {
    args: { kind: Schema.Literals(["track", "album"]), targetId: Schema.String },
    success: ContextMenuMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(({ kind, targetId }) =>
    Effect.tryPromise(() => api.library.shares.create({ targetType: kind, targetId })).pipe(
      Effect.match({
        onSuccess: (created) => {
          const origin = typeof window === "undefined" ? "" : window.location.origin;
          const url = `${origin}${created.path}`;
          if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
            void navigator.clipboard.writeText(url).catch(() => undefined);
          }
          return ContextMenuMessage.SucceededShare({ url });
        },
        onFailure: () => ContextMenuMessage.FailedShare(),
      }),
    ),
  );
}

export const ClearContextMenu = Command.make("ClearContextMenu", {}, () =>
  Effect.sync(() => {
    closeContextMenu();
    return Component.noop;
  }),
);

const clampPosition = (x: number, y: number): { readonly left: number; readonly top: number } => {
  const menuWidth = 236;
  const menuHeight = 290;
  const viewportW = typeof window === "undefined" ? 1280 : window.innerWidth;
  const viewportH = typeof window === "undefined" ? 800 : window.innerHeight;
  const left = Math.max(8, Math.min(x, Math.max(8, viewportW - menuWidth - 8)));
  const top = Math.max(8, Math.min(y, Math.max(8, viewportH - menuHeight - 8)));
  return { left, top };
};

const tagTargetOf = (target: ContextMenuTarget) =>
  target.kind === "track"
    ? { type: "track" as const, id: target.track.id, title: target.track.title }
    : { type: "album" as const, id: target.albumId, title: target.title };

const ContextMenuDef = Html.component({
  name: "ContextMenu",
  model: ContextMenuModel,
  message: ContextMenuMessage,
  restore: false,
});

const ContextMenuNoDeps = ContextMenuDef.make({
  init: () => ({ request: contextMenu.current(), tagging: null, playlisting: null }),
  update: {
    ChangedRequest: ($, { request }) => $.evolve({ request }),
    Dismissed: ($) => $.evolve({ request: null }).run(ClearContextMenu.make()),
    ClickedPlayTrack: ($) => {
      const target = $.model.request?.target;
      if (target?.kind !== "track") return $.evolve({ request: null }).run(ClearContextMenu.make());
      return $.evolve({ request: null }).run(
        ClearContextMenu.make(),
        PlayTrackNow.make({ track: target.track }),
      );
    },
    ClickedPlayNext: ($) => {
      const target = $.model.request?.target;
      if (target?.kind !== "track") return $.evolve({ request: null }).run(ClearContextMenu.make());
      return $.evolve({ request: null }).run(
        ClearContextMenu.make(),
        QueueTrack.make({ track: target.track, mode: "next" }),
        ShowToast.make({ message: t("track.toast.next"), tone: "neutral" }),
      );
    },
    ClickedEnqueue: ($) => {
      const target = $.model.request?.target;
      if (target?.kind !== "track") return $.evolve({ request: null }).run(ClearContextMenu.make());
      return $.evolve({ request: null }).run(
        ClearContextMenu.make(),
        QueueTrack.make({ track: target.track, mode: "end" }),
        ShowToast.make({ message: t("track.toast.queued"), tone: "neutral" }),
      );
    },
    ClickedPlayAlbum: ($) => {
      const target = $.model.request?.target;
      if (target?.kind !== "album") return $.evolve({ request: null }).run(ClearContextMenu.make());
      return $.evolve({ request: null }).run(
        ClearContextMenu.make(),
        PlayAlbum.make({ albumId: target.albumId }).pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: () => ContextMenuMessage.FailedPlayAlbum({ title: target.title }),
          }),
        ),
      );
    },
    ClickedAddToPlaylist: ($) => {
      const target = $.model.request?.target;
      if (target?.kind !== "track") {
        return $.evolve({ request: null }).run(ClearContextMenu.make());
      }
      return $.evolve({
        request: null,
        playlisting: { id: target.track.id, title: target.track.title },
      }).run(ClearContextMenu.make());
    },
    ClickedTag: ($) => {
      const target = $.model.request?.target;
      if (target === undefined) return $.evolve({ request: null }).run(ClearContextMenu.make());
      return $.evolve({ request: null, tagging: tagTargetOf(target) }).run(ClearContextMenu.make());
    },
    ClickedShare: ($) => {
      const target = $.model.request?.target;
      if (target === undefined) return $.evolve({ request: null }).run(ClearContextMenu.make());
      const args =
        target.kind === "track"
          ? { kind: "track" as const, targetId: target.track.id }
          : { kind: "album" as const, targetId: target.albumId };
      return $.evolve({ request: null }).run(
        ClearContextMenu.make(),
        ShareContextTarget.make(args),
      );
    },
    ClickedGoAlbum: ($) => {
      const target = $.model.request?.target;
      if (target === undefined) return $.evolve({ request: null }).run(ClearContextMenu.make());
      const albumId = target.kind === "track" ? target.track.albumId : target.albumId;
      return $.evolve({ request: null }).run(
        ClearContextMenu.make(),
        Router.push(AppRoute, AppRoute.Album({ params: { albumId } })).pipe(Command.asNoop),
      );
    },
    ClickedGoArtist: ($) => {
      const target = $.model.request?.target;
      if (target?.kind !== "track" || target.artistId === null) {
        return $.evolve({ request: null }).run(ClearContextMenu.make());
      }
      return $.evolve({ request: null }).run(
        ClearContextMenu.make(),
        Router.push(AppRoute, AppRoute.Artist({ params: { artistId: target.artistId } })).pipe(
          Command.asNoop,
        ),
      );
    },
    ClosedTagEditor: ($) => $.evolve({ tagging: null }),
    ClosedPlaylistPicker: ($) => $.evolve({ playlisting: null }),
    SucceededShare: ($, { url }) =>
      $.run(ShowToast.make({ message: t("track.toast.shared", { url }), tone: "success" })),
    FailedShare: ($) =>
      $.run(ShowToast.make({ message: t("track.toast.shareFailed"), tone: "danger" })),
    FailedPlayAlbum: ($, { title }) =>
      $.run(ShowToast.make({ message: t("home.playFailed", { title }), tone: "danger" })),
  },
  subscriptions: ({ model }) => [
    Subscription.make(
      "context-menu-state",
      contextMenu.changes.pipe(
        Stream.map((request) => ContextMenuMessage.ChangedRequest({ request })),
      ),
    ),
    (model.request !== null || model.tagging !== null) &&
      HtmlSubscription.onDocument(
        "keydown",
        ({ key }) => {
          if (key !== "Escape") return undefined;
          return model.request !== null
            ? ContextMenuMessage.Dismissed()
            : ContextMenuMessage.ClosedTagEditor();
        },
        { preventDefault: true },
      ),
  ],
  view: (h, model) => {
    const request = model.request;
    const tagging = model.tagging;
    const playlisting = model.playlisting;
    if (request === null && tagging === null && playlisting === null) {
      return h.div.class("context-menu-root");
    }

    const pos = request === null ? { left: 0, top: 0 } : clampPosition(request.x, request.y);
    const target = request?.target;

    return h.div.class("context-menu-root").children(
      request !== null &&
        target !== undefined &&
        h.div
          .class("context-menu-backdrop")
          .on("click", ContextMenuMessage.Dismissed())
          .on("contextmenu", ContextMenuMessage.Dismissed(), { preventDefault: true }),
      request !== null &&
        target !== undefined &&
        h.div
          .class("menu-popup context-menu-popup")
          .attrs({ role: "menu", "aria-label": t("track.menu.contextMenu") })
          .style({ left: `${pos.left}px`, top: `${pos.top}px` })
          .children(
            h.div
              .class("context-menu-head truncate")
              .children(target.kind === "track" ? target.track.title : target.title),
            ...(target.kind === "track"
              ? [
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .on("click", ContextMenuMessage.ClickedPlayTrack())
                    .children(t("track.menu.playNow")),
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .on("click", ContextMenuMessage.ClickedPlayNext())
                    .children(t("track.menu.playNext")),
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .on("click", ContextMenuMessage.ClickedEnqueue())
                    .children(t("track.menu.enqueue")),
                  h.div.class("menu-separator"),
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .on("click", ContextMenuMessage.ClickedAddToPlaylist())
                    .children(t("track.menu.addToPlaylist")),
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item context-menu-primary")
                    .on("click", ContextMenuMessage.ClickedTag())
                    .children(t("track.menu.tag")),
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .on("click", ContextMenuMessage.ClickedShare())
                    .children(t("track.menu.share")),
                  h.div.class("menu-separator"),
                  h.a
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .attr("href", albumHref(target.track.albumId))
                    .on("click", ContextMenuMessage.ClickedGoAlbum(), { preventDefault: true })
                    .children(t("track.menu.goAlbum")),
                  target.artistId !== null &&
                    h.a
                      .attr("role", "menuitem")
                      .class("menu-item")
                      .attr("href", artistHref(target.artistId))
                      .on("click", ContextMenuMessage.ClickedGoArtist(), { preventDefault: true })
                      .children(t("track.menu.goArtist")),
                ]
              : [
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .on("click", ContextMenuMessage.ClickedPlayAlbum())
                    .children(t("track.menu.playAlbum")),
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item context-menu-primary")
                    .on("click", ContextMenuMessage.ClickedTag())
                    .children(t("track.menu.tagAlbum")),
                  h.button
                    .attr("type", "button")
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .on("click", ContextMenuMessage.ClickedShare())
                    .children(t("track.menu.share")),
                  h.div.class("menu-separator"),
                  h.a
                    .attr("role", "menuitem")
                    .class("menu-item")
                    .attr("href", albumHref(target.albumId))
                    .on("click", ContextMenuMessage.ClickedGoAlbum(), { preventDefault: true })
                    .children(t("track.menu.goAlbum")),
                ]),
          ),
      tagging !== null &&
        h.div.class("context-menu-tag-overlay").children(
          h.div.class("context-menu-backdrop").on("click", ContextMenuMessage.ClosedTagEditor()),
          h.div
            .class("context-menu-tag-dialog")
            .attrs({
              role: "dialog",
              "aria-modal": "true",
              "aria-label": t("track.tags.title", { title: tagging.title }),
            })
            .children(
              h.header
                .class("context-menu-tag-head")
                .children(
                  h.strong
                    .class("truncate")
                    .children(t("track.tags.title", { title: tagging.title })),
                  h.button
                    .attr("type", "button")
                    .class("btn btn-ghost btn-sm")
                    .attr("aria-label", t("track.tags.close"))
                    .on("click", ContextMenuMessage.ClosedTagEditor())
                    .children("×"),
                ),
              TagEditor(h, {
                key: `ctx-${tagging.type}-${tagging.id}`,
                props: { target: { type: tagging.type, id: tagging.id } },
              }),
            ),
        ),
      PlaylistPicker(h, {
        key: "ctx-playlist-picker",
        props: {
          trackId: playlisting?.id ?? "",
          title: playlisting?.title ?? "",
          open: playlisting !== null,
        },
        onEmit: {
          Closed: () => ContextMenuMessage.ClosedPlaylistPicker(),
        },
      }),
    );
  },
});

export const ContextMenu = ContextMenuNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(PlayTrackNow.layer, QueueTrack.layer, ShareContextTarget.layer, PlayAlbum.layer),
  ),
);
