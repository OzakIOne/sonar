import { createTranslator } from "@sonar/i18n";
import { h } from "sigil/dom";
import type { Accessor } from "sigil/signal";
import { css } from "../design.ts";
import { SvgIcon } from "./page-kit.ts";
import { closeIcon } from "./player-icons.ts";

const t = createTranslator("fr");

const panelBase = {
  position: "absolute",
  right: "12px",
  bottom: "calc(100% + 8px)",
  zIndex: "var(--z-popover)",
  display: "grid",
  gap: "2",
  width: "min(360px, calc(100vw - 28px))",
  padding: "3",
  borderRadius: "lg",
  background: "surfaceOverlay",
  boxShadow: "var(--shadow-pop)",
  transformOrigin: "bottom right",
  animation: {
    motionSafe: "sonarPanelIn var(--dur-panel) var(--ease-out)",
    reducedMotion: "sonarFadeIn var(--dur-panel) var(--ease-out)",
  },
  '&[data-via="keyboard"]': { animation: "none" },
  mobile: { right: "8px", left: "8px", width: "auto" },
  forcedColors: { border: "1px solid CanvasText" },
} as const;

const iconButton = {
  display: "inline-grid",
  placeItems: "center",
  width: "controlXs",
  height: "controlXs",
  flex: "none",
  borderRadius: "sm",
  color: "fgMuted",
  transition:
    "color var(--dur-hover) ease, background-color var(--dur-hover) ease, transform var(--dur-press) var(--ease-out)",
  "& .icon": { width: "13px", height: "13px" },
  "&:active": { transform: { motionSafe: "scale(0.97)" } },
  "&:hover": { color: { hoverFine: "fg" }, background: { hoverFine: "surface3" } },
  coarse: { width: "controlLg", height: "controlLg" },
} as const;

const ellipsis = { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } as const;

export const panelStyles = {
  panel: css.class(panelBase),
  help: css.class(panelBase, {
    width: "min(640px, calc(100vw - 32px))",
    maxHeight: "min(74dvh, 560px)",
    overflowY: "auto",
    overscrollBehavior: "contain",
    padding: "4",
    gap: "3",
    mobile: { display: "none" },
    coarse: { display: "none" },
  }),
  lyrics: css.class(panelBase, {
    width: "min(24rem, calc(100vw - 32px))",
    maxHeight: "min(70vh, 36rem)",
    display: "flex",
    flexDirection: "column",
  }),
  devices: css.class(panelBase, { gap: "3" }),
  head: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    color: "fgMuted",
    fontSize: "2xs",
    fontWeight: "semibold",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
  }),
  summary: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "2xs",
    fontVariantNumeric: "tabular-nums",
  }),
  iconButton: css.class(iconButton),
  list: css.class({
    display: "grid",
    gap: "1px",
    maxHeight: "300px",
    margin: "0",
    padding: "0",
    overflowY: "auto",
    overscrollBehavior: "contain",
    listStyle: "none",
  }),
  row: css.class({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto auto",
    alignItems: "center",
    gap: "1",
  }),
  title: css.class({
    display: "grid",
    gap: "1px",
    minWidth: "0",
    padding: "4px 6px",
    borderRadius: "sm",
    color: "fg",
    textAlign: "left",
    "& span": { ...ellipsis, fontSize: "xs" },
    "& small": { ...ellipsis, color: "fgMuted", fontSize: "2xs" },
    "&:hover": { color: { hoverFine: "fg" }, background: { hoverFine: "surface3" } },
  }),
  time: css.class({
    color: "fgMuted",
    fontFamily: "mono",
    fontSize: "2xs",
    fontVariantNumeric: "tabular-nums",
  }),
  empty: css.class({ margin: "0", color: "fgMuted", fontSize: "xs" }),
  link: css.class({
    paddingTop: "1.5",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "border",
    color: "accent",
    fontSize: "xs",
  }),
};

export const panelHead = (input: {
  readonly title: string | Accessor<string>;
  readonly onClose: () => void;
}) =>
  h.div(
    { class: `player-panel-head ${panelStyles.head}` },
    h.span(input.title),
    h.button(
      {
        type: "button",
        class: `player-panel-close ${panelStyles.iconButton}`,
        "aria-label": t("player.closePanel"),
        onClick: () => input.onClose(),
      },
      SvgIcon(closeIcon),
    ),
  );
