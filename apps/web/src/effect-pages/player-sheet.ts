import { h } from "sigil/dom";
import type { View } from "sigil/render";
import { css } from "../design.ts";
import { artistRoute, queueRoute } from "../app-route.ts";
import { SvgIcon } from "./page-kit.ts";
import {
  AddToPlaylistButton,
  buttonStyles,
  type PlayerBarContext,
  Transport,
  VolumeGroup,
} from "./player-controls.ts";
import { chevronDownIcon, devicesIcon, queueIcon } from "./player-icons.ts";
import { albumHrefOf, separatorStyle, sheetCoverOf } from "./player-now.ts";
import { RateMenu } from "./player-rate-menu.ts";
import type { NowPlayingTrack } from "./player-snapshot.ts";
import { Timeline } from "./player-timeline.ts";
import { type SheetSwipe, swipeDownToClose } from "./sheet-swipe.ts";
import { t } from "../lib/locale.ts";

const linkHover = {
  "&:hover": { color: { hoverFine: "fg" }, textDecoration: { hoverFine: "underline" } },
} as const;

const styles = {
  dialog: css.class({
    position: "fixed",
    inset: "0",
    width: "100%",
    height: "100%",
    maxWidth: "none",
    maxHeight: "none",
    margin: "0",
    padding: "0",
    border: "0",
    background: "transparent",
    color: "fg",
    overflow: "hidden",
  }),
  backdrop: css.class({
    position: "fixed",
    inset: "0",
    background: "scrim",
    animation: "sonarFadeIn var(--dur-sheet) var(--ease-drawer)",
  }),
  viewport: css.class({
    position: "fixed",
    inset: "0",
    display: "grid",
    alignItems: "end",
    pointerEvents: "none",
  }),
  sheet: css.class({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto auto minmax(0, 1fr) auto auto auto auto",
    alignContent: "space-between",
    gap: "4",
    width: "100%",
    height: "100dvh",
    padding:
      "calc(8px + var(--safe-top)) calc(20px + var(--safe-right)) calc(24px + var(--safe-bottom)) calc(20px + var(--safe-left))",
    overflowY: "auto",
    overscrollBehavior: "contain",
    background: "surface1",
    pointerEvents: "auto",
    animation: {
      motionSafe: "sonarSheetIn var(--dur-sheet) var(--ease-drawer)",
      reducedMotion: "sonarFadeIn var(--dur-pop) var(--ease-out)",
    },
  }),
  grabber: css.class({
    width: "36px",
    height: "4px",
    margin: "0 auto",
    borderRadius: "full",
    background: "borderStrong",
  }),
  head: css.class({
    display: "grid",
    gridTemplateColumns: "44px minmax(0, 1fr) 44px",
    alignItems: "center",
    gap: "2",
  }),
  title: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "xs",
    fontWeight: "semibold",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    textAlign: "center",
  }),
  cover: css.class({
    display: "grid",
    placeItems: "center",
    width: "100%",
    minHeight: "0",
    padding: "8px 0",
    "& .cover": {
      width: "min(100%, 380px, 44dvh)",
      height: "auto",
      aspectRatio: "1 / 1",
      minWidth: "0",
      borderRadius: "lg",
      boxShadow: "var(--shadow-modal)",
    },
  }),
  meta: css.class({ display: "grid", gap: "0", minWidth: "0" }),
  track: css.class(linkHover, {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: "2",
    lineClamp: "2",
    minHeight: "24px",
    margin: "0",
    paddingTop: "1",
    overflow: "hidden",
    overflowWrap: "anywhere",
    color: "fg",
    fontSize: "xl",
    fontWeight: "bold",
    letterSpacing: "-0.015em",
    lineHeight: 1.15,
  }),
  artists: css.class({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "1",
    minWidth: "0",
    margin: "0",
    color: "fgMuted",
    fontSize: "md",
    lineHeight: 1.3,
  }),
  artist: css.class(linkHover, {
    display: "inline-flex",
    alignItems: "center",
    minHeight: "24px",
    minWidth: "0",
    padding: "4px 0",
    overflowWrap: "anywhere",
    color: "inherit",
    coarse: { minHeight: "controlLg" },
  }),
  tools: css.class({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: "4",
  }),
};

export const NowPlayingSheet = <Requirement>(input: {
  readonly context: PlayerBarContext;
  readonly active: NowPlayingTrack;
  readonly annotations: ReadonlyArray<View<string, never, Requirement> | null>;
}) => {
  const context = input.context;
  const active = input.active;
  const close = () => context.ui.send.CloseSheet();
  const album = albumHrefOf(active);
  let backdrop: HTMLElement | null = null;
  let swipe: SheetSwipe | null = null;
  const slideClosed = () => (swipe === null ? close() : swipe.dismiss());
  return h.div(
    { class: `player-sheet-dialog ${styles.dialog}` },
    h.div({
      class: `player-sheet-backdrop ${styles.backdrop}`,
      onClick: slideClosed,
      ref: (element) => {
        backdrop = element;
      },
    }),
    h.div(
      { class: `player-sheet-viewport ${styles.viewport}` },
      h.div(
        {
          class: `player-sheet ${styles.sheet}`,
          role: "dialog",
          "aria-label": t("player.nowPlaying"),
          ref: (element) => {
            swipe = swipeDownToClose({ sheet: element, backdrop: () => backdrop, onClose: close });
          },
        },
        h.div({ class: `player-sheet-grabber ${styles.grabber}`, "aria-hidden": "true" }),
        h.div(
          { class: `player-sheet-head ${styles.head}` },
          h.button(
            {
              type: "button",
              class: `player-btn ${buttonStyles.base}`,
              "aria-label": t("player.closeNowPlaying"),
              onClick: slideClosed,
            },
            SvgIcon(chevronDownIcon),
          ),
          h.h2({ class: `player-sheet-title ${styles.title}` }, t("player.nowPlaying")),
          h.a(
            {
              class: `player-btn ${buttonStyles.base}`,
              href: queueRoute.href(),
              "aria-label": t("player.openQueue"),
              onClick: close,
            },
            SvgIcon(queueIcon),
          ),
        ),
        h.div({ class: `player-sheet-cover ${styles.cover}` }, sheetCoverOf(active)),
        h.div(
          { class: `player-sheet-meta ${styles.meta}` },
          album === null
            ? h.p({ class: `player-sheet-track ${styles.track}` }, active.title)
            : h.a(
                { class: `player-sheet-track ${styles.track}`, href: album, onClick: close },
                active.title,
              ),
          h.p(
            { class: `player-sheet-artists ${styles.artists}` },
            ...active.artists.flatMap((artist, index) => [
              index > 0
                ? h.span({ class: `player-sep ${separatorStyle}`, "aria-hidden": "true" }, "·")
                : null,
              h.a(
                {
                  class: `player-sheet-artist ${styles.artist}`,
                  href: artistRoute.href({ params: { artistId: artist.id } }),
                  onClick: close,
                },
                artist.name,
              ),
            ]),
          ),
        ),
        Timeline(context),
        Transport(context),
        h.div(
          { class: `player-sheet-tools ${styles.tools}` },
          ...input.annotations,
          AddToPlaylistButton(context),
          RateMenu(context),
          h.button(
            {
              type: "button",
              class: `player-btn ${buttonStyles.base}`,
              "aria-expanded": () => (context.ui.value().panel === "devices" ? "true" : "false"),
              "aria-label": t("player.devices"),
              title: t("player.devices"),
              onClick: () => {
                close();
                context.ui.send.TogglePanel({ panel: "devices", via: "pointer" });
              },
            },
            SvgIcon(devicesIcon),
          ),
          VolumeGroup(context),
        ),
      ),
    ),
  );
};
