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
import { addToPlaylistIcon, playIcon, queueIcon } from "./player-icons.ts";
import { albumIcon, artistIcon, playNextIcon, shareIcon, tagIcon } from "./menu-icons.ts";
import { SvgIcon, ui } from "./page-kit.ts";
import { playAlbum } from "./play-album.ts";
import { PlaylistPicker } from "./playlist-picker.ts";
import { TagEditor } from "./tag-editor.ts";
import { t } from "../lib/locale.ts";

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

const MENU_WIDTH = 248;

const clampPosition = (x: number, y: number): { readonly left: number; readonly top: number } => {
  const menuWidth = MENU_WIDTH;
  const menuHeight = 340;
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
    maxWidth: "calc(100vw - 16px)",
    maxHeight: "calc(100dvh - 16px)",
    overflowY: "auto",
    overscrollBehavior: "contain",
    padding: "1",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surfaceOverlay",
    boxShadow: "pop",
    zIndex: 56,
    display: "flex",
    flexDirection: "column",
    gap: "0",
  }),
  head: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
    paddingInline: "2",
    paddingTop: "2",
    paddingBottom: "2",
    marginBottom: "1",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  headTitle: css.class({
    fontSize: "sm",
    fontWeight: "semibold",
    color: "fg",
  }),
  headSubtitle: css.class({
    fontSize: "xs",
    color: "fgMuted",
  }),
  item: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    width: "full",
    minHeight: "32px",
    coarse: { minHeight: "controlLg" },
    paddingInline: "2",
    paddingBlock: "1.5",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    textDecoration: "none",
    cursor: "pointer",
    outlineStyle: "none",
    _hover: { backgroundColor: "surface2" },
    _focusVisible: { backgroundColor: "surface2" },
  }),
  itemIcon: css.class({
    display: "inline-flex",
    width: "iconMd",
    height: "iconMd",
    flexShrink: 0,
    color: "fgMuted",
  }),
  separator: css.class({
    height: "1px",
    backgroundColor: "borderSubtle",
    marginBlock: "1",
    marginInline: "1.5",
  }),
  tagHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    marginBottom: "3",
  }),
};

interface MenuEntry {
  readonly icon: ReadonlyArray<string>;
  readonly label: string;
  readonly onSelect: () => void;
  readonly href?: string;
}

const menuItem = (entry: MenuEntry) => {
  const content = [
    h.span({ class: styles.itemIcon }, SvgIcon(entry.icon)),
    h.span({ class: `truncate ${ui.truncate}` }, entry.label),
  ];
  if (entry.href === undefined) {
    return h.button(
      {
        type: "button",
        role: "menuitem",
        class: `menu-item ${styles.item}`,
        onClick: entry.onSelect,
      },
      ...content,
    );
  }
  return h.a(
    {
      role: "menuitem",
      class: `menu-item ${styles.item}`,
      href: entry.href,
      onClick: (event) => {
        event.preventDefault();
        entry.onSelect();
      },
    },
    ...content,
  );
};

const menuSeparator = () =>
  h.div({ class: `menu-separator ${styles.separator}`, role: "separator" });

const menuHead = (title: string, subtitle: string) =>
  h.div(
    { class: `context-menu-head ${styles.head}` },
    h.span({ class: `truncate ${styles.headTitle} ${ui.truncate}` }, title),
    h.span({ class: `truncate ${styles.headSubtitle} ${ui.truncate}` }, subtitle),
  );

const focusMenuItem = (popup: HTMLElement, step: "first" | "last" | 1 | -1): void => {
  const items = Array.from(popup.querySelectorAll<HTMLElement>("[role='menuitem']"));
  if (items.length === 0) return;
  const current = items.findIndex((item) => item === popup.ownerDocument.activeElement);
  const index =
    step === "first"
      ? 0
      : step === "last"
        ? items.length - 1
        : (Math.max(current, step === 1 ? -1 : 0) + step + items.length) % items.length;
  items[index]?.focus();
};

const menuKeySteps: Readonly<Record<string, "first" | "last" | 1 | -1>> = {
  ArrowDown: 1,
  ArrowUp: -1,
  Home: "first",
  End: "last",
};

export const ContextMenu = component(() =>
  Effect.gen(function* () {
    const router = yield* Router;
    const run = yield* FiberSet.makeRuntime<Toasts>();
    const request = yield* fromStream(contextMenu.changes, contextMenu.current());
    const overlay = yield* useMachine(overlayMachine);

    let popupElement: HTMLElement | undefined;
    let returnFocusTo: HTMLElement | null = null;
    const restoreFocus = () => {
      if (returnFocusTo?.isConnected === true) returnFocusTo.focus();
    };
    const doc = globalThis.document;
    if (doc !== undefined) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Tab" && request() !== null) {
          event.preventDefault();
          dismiss();
          return;
        }
        const step = menuKeySteps[event.key];
        if (step !== undefined && request() !== null && popupElement !== undefined) {
          event.preventDefault();
          focusMenuItem(popupElement, step);
          return;
        }
        if (event.key !== "Escape") return;
        if (request() !== null) {
          event.preventDefault();
          dismiss();
          return;
        }
        if (overlay.value().tagging !== null) {
          event.preventDefault();
          closeTag();
        }
      };
      doc.addEventListener("keydown", onKeyDown);
      onCleanup(() => {
        doc.removeEventListener("keydown", onKeyDown);
      });
    }

    const dismiss = () => {
      closeContextMenu();
      restoreFocus();
    };

    const closeTag = () => {
      overlay.send.CloseTag();
      restoreFocus();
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

    const onGoAlbum = (albumId: string) => {
      dismiss();
      void run(router.navigate(albumRoute, { params: { albumId } }));
    };

    const onGoArtist = (artistId: string) => {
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
                style: () => ({
                  left: `${pos().left}px`,
                  top: `${pos().top}px`,
                  width: `${MENU_WIDTH}px`,
                }),
                ref: (element) => {
                  popupElement = element;
                  const active = element.ownerDocument.activeElement;
                  returnFocusTo =
                    active instanceof HTMLElement && active !== element.ownerDocument.body
                      ? active
                      : null;
                  queueMicrotask(() => focusMenuItem(element, "first"));
                },
              },
              () => {
                const target = req().target;
                if (target.kind === "track") {
                  const artistId = target.artistId;
                  return [
                    menuHead(
                      target.track.title,
                      target.track.artists.map((artist) => artist.name).join(", ") ||
                        target.track.albumTitle,
                    ),
                    menuItem({
                      icon: playIcon,
                      label: t("track.menu.playNow"),
                      onSelect: () => onPlayTrack(target),
                    }),
                    menuItem({
                      icon: playNextIcon,
                      label: t("track.menu.playNext"),
                      onSelect: () => onPlayNext(target),
                    }),
                    menuItem({
                      icon: queueIcon,
                      label: t("track.menu.enqueue"),
                      onSelect: () => onEnqueue(target),
                    }),
                    menuSeparator(),
                    menuItem({
                      icon: addToPlaylistIcon,
                      label: t("track.menu.addToPlaylist"),
                      onSelect: () => onAddToPlaylist(target),
                    }),
                    menuItem({
                      icon: tagIcon,
                      label: t("track.menu.tag"),
                      onSelect: () => onTag(target),
                    }),
                    menuItem({
                      icon: shareIcon,
                      label: t("track.menu.share"),
                      onSelect: () => shareTarget(target),
                    }),
                    menuSeparator(),
                    menuItem({
                      icon: albumIcon,
                      label: t("track.menu.goAlbum"),
                      href: albumRoute.href({ params: { albumId: target.track.albumId } }),
                      onSelect: () => onGoAlbum(target.track.albumId),
                    }),
                    artistId === null
                      ? null
                      : menuItem({
                          icon: artistIcon,
                          label: t("track.menu.goArtist"),
                          href: artistRoute.href({ params: { artistId } }),
                          onSelect: () => onGoArtist(artistId),
                        }),
                  ];
                }

                return [
                  menuHead(target.title, t("palette.hint.album")),
                  menuItem({
                    icon: playIcon,
                    label: t("track.menu.playAlbum"),
                    onSelect: () => onPlayAlbum(target),
                  }),
                  menuItem({
                    icon: tagIcon,
                    label: t("track.menu.tagAlbum"),
                    onSelect: () => onTag(target),
                  }),
                  menuItem({
                    icon: shareIcon,
                    label: t("track.menu.share"),
                    onSelect: () => shareTarget(target),
                  }),
                  menuSeparator(),
                  menuItem({
                    icon: albumIcon,
                    label: t("track.menu.goAlbum"),
                    href: albumRoute.href({ params: { albumId: target.albumId } }),
                    onSelect: () => onGoAlbum(target.albumId),
                  }),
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
              onClick: closeTag,
            }),
            h.div(
              {
                class: `context-menu-tag-dialog ${ui.dialogContent}`,
                ref: (element) => {
                  queueMicrotask(() => element.querySelector<HTMLElement>("input")?.focus());
                },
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
                    class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                    "aria-label": t("track.tags.close"),
                    onClick: closeTag,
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
