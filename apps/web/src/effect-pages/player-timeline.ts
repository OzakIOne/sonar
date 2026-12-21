import { createTranslator } from "@sonar/i18n";
import { h } from "sigil/dom";
import { css } from "../design.ts";
import { formatDuration } from "../lib/format.ts";
import { seekTo } from "../lib/player.ts";
import { type PlayerBarContext, rangeStyles } from "./player-controls.ts";
import { fraction } from "./player-snapshot.ts";

const t = createTranslator("fr");

const timeBase = {
  color: "fgMuted",
  fontFamily: "mono",
  fontSize: "2xs",
  fontVariantNumeric: "tabular-nums",
  lineHeight: 1,
  textAlign: "center",
} as const;

const railInset = { position: "absolute", left: "7px", right: "7px" } as const;

const fill = {
  position: "absolute",
  inset: "0",
  width: "100%",
  borderRadius: "inherit",
  transformOrigin: "left center",
} as const;

const styles = {
  timeline: css.class({
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "2",
    width: "100%",
    maxWidth: "620px",
    ".player-sheet &": { maxWidth: "none" },
  }),
  elapsed: css.class(timeBase, {
    gridColumn: "1",
    minWidth: "34px",
    ".player-sheet &": { display: "block" },
  }),
  duration: css.class(timeBase, {
    gridColumn: "3",
    minWidth: "40px",
    padding: "2px 4px",
    borderRadius: "xs",
    cursor: "pointer",
    "&:hover": { color: { hoverFine: "fg" }, background: { hoverFine: "surface3" } },
    ".player-sheet &": {
      display: { coarse: "inline-flex" },
      alignItems: { coarse: "center" },
      justifyContent: { coarse: "center" },
      minHeight: { coarse: "controlLg" },
      minWidth: { coarse: "controlLg" },
    },
  }),
  seekBar: css.class({
    position: "relative",
    display: "flex",
    alignItems: "center",
    gridColumn: "2",
    minWidth: "0",
    height: "18px",
    overflow: "clip",
    "&:focus-within": {
      borderRadius: "full",
      outline: "2px solid",
      outlineColor: "focusRing",
      outlineOffset: "2px",
    },
    "&:has(:focus:not(:focus-visible))": { outline: "none" },
    ".player-sheet &": { height: "44px" },
    "&:hover .player-seek-track": {
      transform: { hoverFineMotion: "translateY(-50%) scaleY(1.5)" },
    },
    "&:hover .player-seek-thumb": {
      opacity: { hoverFine: 1 },
      background: { hoverFine: "accent" },
      transform: { hoverFineMotion: "translate(-50%, -50%) scale(1.12)" },
    },
    "&:focus-within .player-seek-thumb": {
      opacity: { hoverFine: 1 },
      background: { hoverFine: "accent" },
      transform: { hoverFineMotion: "translate(-50%, -50%) scale(1.12)" },
    },
  }),
  track: css.class(railInset, {
    top: "50%",
    height: "4px",
    transform: "translateY(-50%)",
    borderRadius: "full",
    background: "borderStrong",
    overflow: "hidden",
    pointerEvents: "none",
    transition: "transform var(--dur-hover) var(--ease-out)",
    forcedColors: { border: "1px solid ButtonBorder" },
  }),
  buffer: css.class(fill, { background: "accentMuted" }),
  played: css.class(fill, {
    background: "accent",
    forcedColors: { borderTop: "4px solid Highlight" },
  }),
  rail: css.class(railInset, { top: "0", bottom: "0", pointerEvents: "none" }),
  thumb: css.class({
    position: "absolute",
    left: "0",
    top: "50%",
    width: "12px",
    height: "12px",
    transform: "translate(-50%, -50%)",
    borderRadius: "full",
    background: "fg",
    boxShadow: "0 0 0 1px var(--border)",
    transition:
      "opacity var(--dur-fast) var(--ease-out), transform var(--dur-press) var(--ease-out), background-color var(--dur-hover) ease",
    hoverFine: { opacity: 0 },
    forcedColors: { border: "2px solid Highlight" },
  }),
};

export const Timeline = (context: PlayerBarContext) => {
  const ui = context.ui;
  return h.div(
    { class: `player-timeline ${styles.timeline}` },
    h.span({ class: `player-time ${styles.elapsed}` }, () => formatDuration(context.shown())),
    h.div(
      { class: `player-seek-bar ${styles.seekBar}` },
      h.div(
        { class: `player-seek-track ${styles.track}`, "aria-hidden": "true" },
        h.div({
          class: `player-seek-buffer ${styles.buffer}`,
          style: () => ({
            transform: `scaleX(${fraction(context.snap().buffered, context.duration())})`,
          }),
        }),
        h.div({
          class: `player-seek-played ${styles.played}`,
          style: () => ({ transform: `scaleX(${context.played()})` }),
        }),
      ),
      h.div(
        {
          class: `player-seek-rail ${styles.rail}`,
          "aria-hidden": "true",
          style: () => ({ transform: `translateX(${context.played() * 100}%)` }),
        },
        h.div({ class: `player-seek-thumb ${styles.thumb}` }),
      ),
      h.input({
        class: `player-range player-range--overlay ${rangeStyles.overlay}`,
        type: "range",
        min: "0",
        max: () => String(Math.round(context.duration())),
        step: "1",
        "data-swipe-ignore": "",
        "aria-label": t("player.seek"),
        "aria-valuetext": () =>
          `${formatDuration(context.shown())} / ${formatDuration(context.duration())}`,
        value: () => String(Math.min(Math.round(context.shown()), Math.round(context.duration()))),
        onInput: (event) => {
          ui.send.SetScrub({ seconds: Number(event.currentTarget.value) });
        },
        onChange: (event) => {
          const seconds = Number(event.currentTarget.value);
          ui.send.SetScrub({ seconds: null });
          seekTo(seconds);
        },
      }),
    ),
    h.button(
      {
        type: "button",
        class: `player-time player-time--duration ${styles.duration}`,
        "aria-label": () =>
          ui.value().showRemaining ? t("player.elapsed") : t("player.remaining"),
        title: () => (ui.value().showRemaining ? t("player.elapsed") : t("player.remaining")),
        onClick: () => ui.send.ToggleRemaining(),
      },
      () =>
        ui.value().showRemaining
          ? `-${formatDuration(Math.max(0, context.duration() - context.shown()))}`
          : formatDuration(context.duration()),
    ),
  );
};
