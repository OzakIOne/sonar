import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component, Show } from "sigil/render";
import { Router } from "sigil/router";
import { fromStream, onCleanup } from "sigil/signal";
import { albumRoute, artistRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { closeContextMenu, contextMenu, type ContextMenuTarget } from "../lib/context-menu.ts";
import { enqueue, enqueueNext, playQueue } from "../lib/player.ts";
import { Toasts, showToast } from "../lib/toast.ts";
import { ui } from "./page-kit.ts";
import { playAlbum } from "./play-album.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import { TagEditor } from "./tag-editor.ts";

const t = createTranslator("fr");

const TagTargetSchema = Schema.Struct({
  type: Schema.Literals(["track", "album"]),
  id: Schema.String,
  title: Schema.String,
});

const PlaylistTargetSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
});

const OverlayStateSchema = Schema.Struct({
  tagging: Schema.NullOr(TagTargetSchema),
  playlisting: Schema.NullOr(PlaylistTargetSchema),
});

const overlayMachine = valueMachine({
  name: "context-menu-overlay",
  schema: OverlayStateSchema,
  initial: { tagging: null, playlisting: null },
  events: {
    OpenTag: { target: TagTargetSchema },
    CloseTag: {},
    OpenPlaylist: { target: PlaylistTargetSchema },
    ClosePlaylist: {},
  },
  on: {
    OpenTag: (state, { target }) => ({ ...state, tagging: target }),
    CloseTag: (state) => ({ ...state, tagging: null }),
    OpenPlaylist: (state, { target }) => ({ ...state, playlisting: target }),
    ClosePlaylist: (state) => ({ ...state, playlisting: null }),
  },
});

const clampPosition = (x: number, y: number): { readonly left: number; readonly top: number } => {
  const menuWidth = 236;
  const menuHeight = 290;
  const viewportW = globalThis.window?.innerWidth ?? 1280;
  const viewportH = globalThis.window?.innerHeight ?? 800;
  const left = Math.max(8, Math.min(x, Math.max(8, viewportW - menuWidth - 8)));
  const top = Math.max(8, Math.min(y, Math.max(8, viewportH - menuHeight - 8)));
  return { left, top };
};

const tagTargetOf = (target: ContextMenuTarget) =>
  target.kind === "track"
    ? { type: "track" as const, id: target.track.id, title: target.track.title }
    : { type: "album" as const, id: target.albumId, title: target.title };

const styles = {
  backdrop: css.class({
    position: "fixed",
    inset: "0",
    zIndex: 55,
  }),
  popup: css.class({
    position: "fixed",
    minWidth: "220px",
    maxWidth: "260px",
    padding: "1.5",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surfaceOverlay",
    boxShadow: "pop",
    zIndex: 56,
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  head: css.class({
    paddingInline: "2.5",
    paddingBlock: "1.5",
    fontSize: "xs",
    fontWeight: "semibold",
    color: "fgMuted",
  }),
  item: css.class({
    display: "flex",
    alignItems: "center",
    width: "full",
    paddingInline: "2.5",
    paddingBlock: "1.5",
    borderRadius: "xs",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
  }),
  itemPrimary: css.class({
    color: "accent",
    fontWeight: "medium",
  }),
  separator: css.class({
    height: "1px",
    backgroundColor: "borderSubtle",
    marginBlock: "1",
  }),
  tagHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    marginBottom: "3",
  }),
};

export const ContextMenu = component(() =>
  Effect.gen(function* () {
    const router = yield* Router;
    const run = yield* FiberSet.makeRuntime<Toasts>();
    const request = yield* fromStream(contextMenu.changes, contextMenu.current());
    const overlay = yield* useMachine(overlayMachine);

    const doc = globalThis.document;
    if (doc !== undefined) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        if (request() !== null) {
          event.preventDefault();
          closeContextMenu();
          return;
        }
        if (overlay.value().tagging !== null) {
          event.preventDefault();
          overlay.send.CloseTag();
        }
      };
      doc.addEventListener("keydown", onKeyDown);
      onCleanup(() => {
        doc.removeEventListener("keydown", onKeyDown);
      });
    }

    const dismiss = () => {
      closeContextMenu();
    };

    const shareTarget = (target: ContextMenuTarget) => {
      dismiss();
      const args =
        target.kind === "track"
          ? { targetType: "track" as const, targetId: target.track.id }
          : { targetType: "album" as const, targetId: target.albumId };
      void run(
        Effect.tryPromise(() => api.library.shares.create(args)).pipe(
          Effect.matchEffect({
            onSuccess: (created) => {
              const origin = globalThis.window?.location?.origin ?? "";
              const url = `${origin}${created.path}`;
              const clipboard = globalThis.navigator?.clipboard;
              if (clipboard !== undefined) {
                void clipboard.writeText(url).catch(() => undefined);
              }
              return showToast({
                message: t("track.toast.shared", { url }),
                tone: "success",
              });
            },
            onFailure: () =>
              showToast({
                message: t("track.toast.shareFailed"),
                tone: "danger",
              }),
          }),
        ),
      );
    };

    const onPlayTrack = (target: ContextMenuTarget) => {
      dismiss();
      if (target.kind !== "track") return;
      playQueue({ tracks: [target.track], start: 0 });
    };

    const onPlayNext = (target: ContextMenuTarget) => {
      dismiss();
      if (target.kind !== "track") return;
      enqueueNext(target.track);
      void run(showToast({ message: t("track.toast.next"), tone: "neutral" }));
    };

    const onEnqueue = (target: ContextMenuTarget) => {
      dismiss();
      if (target.kind !== "track") return;
      enqueue(target.track);
      void run(showToast({ message: t("track.toast.queued"), tone: "neutral" }));
    };

    const onPlayAlbum = (target: ContextMenuTarget) => {
      dismiss();
      if (target.kind !== "album") return;
      void run(
        playAlbum(target.albumId).pipe(
          Effect.catch(() =>
            showToast({
              message: t("home.playFailed", { title: target.title }),
              tone: "danger",
            }),
          ),
        ),
      );
    };

    const onAddToPlaylist = (target: ContextMenuTarget) => {
      dismiss();
      if (target.kind !== "track") return;
      overlay.send.OpenPlaylist({
        target: { id: target.track.id, title: target.track.title },
      });
    };

    const onTag = (target: ContextMenuTarget) => {
      dismiss();
      overlay.send.OpenTag({ target: tagTargetOf(target) });
    };

    const onGoAlbum = (event: MouseEvent, albumId: string) => {
      event.preventDefault();
      dismiss();
      void run(router.navigate(albumRoute, { params: { albumId } }));
    };

    const onGoArtist = (event: MouseEvent, artistId: string) => {
      event.preventDefault();
      dismiss();
      void run(router.navigate(artistRoute, { params: { artistId } }));
    };

    return h.div(
      { class: "context-menu-root" },
      Show({
        when: request,
        children: (req) => {
          const pos = () => clampPosition(req().x, req().y);
          return h.div(
            h.div({
              class: `context-menu-backdrop ${styles.backdrop}`,
              onClick: dismiss,
              onContextMenu: (event) => {
                event.preventDefault();
                dismiss();
              },
            }),
            h.div(
              {
                class: `menu-popup context-menu-popup ${styles.popup}`,
                role: "menu",
                "aria-label": t("track.menu.contextMenu"),
                style: () => ({ left: `${pos().left}px`, top: `${pos().top}px` }),
              },
              () => {
                const target = req().target;
                if (target.kind === "track") {
                  return [
                    h.div(
                      { class: `context-menu-head truncate ${styles.head} ${ui.truncate}` },
                      target.track.title,
                    ),
                    h.button(
                      {
                        type: "button",
                        role: "menuitem",
                        class: `menu-item ${styles.item}`,
                        onClick: () => onPlayTrack(target),
                      },
                      t("track.menu.playNow"),
                    ),
                    h.button(
                      {
                        type: "button",
                        role: "menuitem",
                        class: `menu-item ${styles.item}`,
                        onClick: () => onPlayNext(target),
                      },
                      t("track.menu.playNext"),
                    ),
                    h.button(
                      {
                        type: "button",
                        role: "menuitem",
                        class: `menu-item ${styles.item}`,
                        onClick: () => onEnqueue(target),
                      },
                      t("track.menu.enqueue"),
                    ),
                    h.div({ class: `menu-separator ${styles.separator}` }),
                    h.button(
                      {
                        type: "button",
                        role: "menuitem",
                        class: `menu-item ${styles.item}`,
                        onClick: () => onAddToPlaylist(target),
                      },
                      t("track.menu.addToPlaylist"),
                    ),
                    h.button(
                      {
                        type: "button",
                        role: "menuitem",
                        class: `menu-item context-menu-primary ${styles.item} ${styles.itemPrimary}`,
                        onClick: () => onTag(target),
                      },
                      t("track.menu.tag"),
                    ),
                    h.button(
                      {
                        type: "button",
                        role: "menuitem",
                        class: `menu-item ${styles.item}`,
                        onClick: () => shareTarget(target),
                      },
                      t("track.menu.share"),
                    ),
                    h.div({ class: `menu-separator ${styles.separator}` }),
                    h.a(
                      {
                        role: "menuitem",
                        class: `menu-item ${styles.item}`,
                        href: albumRoute.href({ params: { albumId: target.track.albumId } }),
                        onClick: (event) => onGoAlbum(event, target.track.albumId),
                      },
                      t("track.menu.goAlbum"),
                    ),
                    target.artistId !== null
                      ? h.a(
                          {
                            role: "menuitem",
                            class: `menu-item ${styles.item}`,
                            href: artistRoute.href({ params: { artistId: target.artistId } }),
                            onClick: (event) => {
                              if (target.artistId !== null) onGoArtist(event, target.artistId);
                            },
                          },
                          t("track.menu.goArtist"),
                        )
                      : null,
                  ];
                }

                return [
                  h.div(
                    { class: `context-menu-head truncate ${styles.head} ${ui.truncate}` },
                    target.title,
                  ),
                  h.button(
                    {
                      type: "button",
                      role: "menuitem",
                      class: `menu-item ${styles.item}`,
                      onClick: () => onPlayAlbum(target),
                    },
                    t("track.menu.playAlbum"),
                  ),
                  h.button(
                    {
                      type: "button",
                      role: "menuitem",
                      class: `menu-item context-menu-primary ${styles.item} ${styles.itemPrimary}`,
                      onClick: () => onTag(target),
                    },
                    t("track.menu.tagAlbum"),
                  ),
                  h.button(
                    {
                      type: "button",
                      role: "menuitem",
                      class: `menu-item ${styles.item}`,
                      onClick: () => shareTarget(target),
                    },
                    t("track.menu.share"),
                  ),
                  h.div({ class: `menu-separator ${styles.separator}` }),
                  h.a(
                    {
                      role: "menuitem",
                      class: `menu-item ${styles.item}`,
                      href: albumRoute.href({ params: { albumId: target.albumId } }),
                      onClick: (event) => onGoAlbum(event, target.albumId),
                    },
                    t("track.menu.goAlbum"),
                  ),
                ];
              },
            ),
          );
        },
      }),
      Show({
        when: () => overlay.value().tagging,
        children: (tagging) =>
          h.div(
            { class: "context-menu-tag-overlay" },
            h.div({
              class: `context-menu-backdrop ${ui.dialogBackdrop}`,
              onClick: () => overlay.send.CloseTag(),
            }),
            h.div(
              {
                class: `context-menu-tag-dialog ${ui.dialogContent}`,
                role: "dialog",
                "aria-modal": "true",
                "aria-label": () => t("track.tags.title", { title: tagging().title }),
              },
              h.header(
                { class: `context-menu-tag-head ${styles.tagHead}` },
                h.strong({ class: `truncate ${ui.truncate}` }, () =>
                  t("track.tags.title", { title: tagging().title }),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                    "aria-label": t("track.tags.close"),
                    onClick: () => overlay.send.CloseTag(),
                  },
                  "×",
                ),
              ),
              TagEditor({
                target: { type: tagging().type, id: tagging().id },
              }),
            ),
          ),
      }),
      Show({
        when: () => overlay.value().playlisting,
        children: (playlisting) =>
          PlaylistPicker({
            trackId: playlisting().id,
            title: playlisting().title,
            open: true,
            onClose: () => overlay.send.ClosePlaylist(),
          }),
      }),
    );
  }),
);
