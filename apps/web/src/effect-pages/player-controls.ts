import { createTranslator } from "@sonar/i18n";
import { h } from "sigil/dom";
import type { Accessor } from "sigil/signal";
import { css } from "../design.ts";
import {
  cycleRate,
  cycleRepeat,
  next,
  retry,
  seekBy,
  setVolume,
  toggleMute,
  togglePlay,
  toggleShuffle,
} from "../lib/player.ts";
import type { PlayerShortcutAction } from "../lib/player-shortcuts.ts";
import { SvgIcon } from "./page-kit.ts";
import type { PlayerBarUi } from "./player-bar-machine.ts";
import {
  addToPlaylistIcon,
  errorIcon,
  forwardIcon,
  nextIcon,
  pauseIcon,
  playIcon,
  previousIcon,
  repeatIcon,
  rewindIcon,
  shuffleIcon,
} from "./player-icons.ts";
import {
  type NowPlayingTrack,
  type PlayerSnapshot,
  rateLabel,
  rateNumber,
  repeatLabel,
  restartOrPrevious,
  volumeIconOf,
} from "./player-snapshot.ts";

const t = createTranslator("fr");

const SkipSeconds = 10;

export interface PlayerBarContext {
  readonly snap: Accessor<PlayerSnapshot>;
  readonly ui: PlayerBarUi;
  readonly ariaShortcut: (action: PlayerShortcutAction) => string | undefined;
  readonly track: Accessor<NowPlayingTrack | null>;
  readonly duration: Accessor<number>;
  readonly shown: Accessor<number>;
  readonly played: Accessor<number>;
}

const buttonBase = {
  position: "relative",
  display: "inline-grid",
  placeItems: "center",
  width: "32px",
  height: "32px",
  flex: "none",
  borderRadius: "full",
  color: "fgMuted",
  transition:
    "color var(--dur-hover) ease, background-color var(--dur-hover) ease, transform var(--dur-press) var(--ease-out)",
  "&.active": { color: "accent" },
  "&.active::after": {
    content: '""',
    position: "absolute",
    bottom: "2px",
    width: "3px",
    height: "3px",
    borderRadius: "full",
    background: "currentColor",
  },
  '&[aria-disabled="true"]': { opacity: 0.4 },
  "&:active": { transform: { motionSafe: "scale(0.96)" } },
  "&:hover": { color: { hoverFine: "fg" }, background: { hoverFine: "surface3" } },
  "&.active:hover": { color: { hoverFine: "fg" } },
  '&[aria-disabled="true"]:hover': {
    color: { hoverFine: "fgMuted" },
    background: { hoverFine: "none" },
  },
  coarse: { width: "controlLg", height: "controlLg" },
  ".player-sheet &": { width: "controlLg", height: "controlLg" },
} as const;

const stepExtra = {
  width: "34px",
  height: "34px",
  "& .icon": { width: "17px", height: "17px", fill: "currentColor" },
} as const;

const playExtra = {
  width: "36px",
  height: "36px",
  margin: "0 4px",
  background: "fg",
  color: "surface0",
  boxShadow: "0 2px 10px rgb(0 0 0 / 28%)",
  "& .icon": { width: "iconLg", height: "iconLg", fill: "currentColor" },
  "&:active": { transform: { motionSafe: "scale(0.97)" } },
  "&.loading::before": {
    content: '""',
    position: "absolute",
    inset: "-3px",
    border: "2px solid",
    borderColor: { motionSafe: "accentMuted", reducedMotion: "accent" },
    borderTopColor: "accent",
    borderRadius: "full",
    animation: { motionSafe: "sonarSpin 760ms linear infinite" },
  },
  "&:hover": {
    color: { hoverFine: "surface0" },
    background: { hoverFine: "accentHover" },
    transform: { hoverFineMotion: "scale(1.04)" },
  },
  forcedColors: { border: "1px solid ButtonText" },
  ".player-sheet &": { width: "60px", height: "60px", margin: "0" },
  ".player-sheet & .icon": { width: "24px", height: "24px" },
} as const;

const errorExtra = {
  background: "danger",
  color: "surface0",
  "&:hover": { color: { hoverFine: "surface0" }, background: { hoverFine: "dangerHover" } },
} as const;

const miniPlace = {
  mobile: { width: "controlLg", height: "controlLg", margin: "0" },
} as const;

const miniPlayExtra = {
  mobile: { background: "transparent", color: "fg", boxShadow: "none" },
} as const;

const miniErrorExtra = {
  mobile: { background: "danger", color: "surface0" },
} as const;

export const buttonStyles = {
  base: css.class(buttonBase),
  mode: css.class(buttonBase, { width: "30px", height: "30px" }),
  step: css.class(buttonBase, stepExtra),
  miniNext: css.class(buttonBase, stepExtra, miniPlace),
  skip: css.class(buttonBase, {
    width: "28px",
    height: "28px",
    "& .icon": { width: "iconSm", height: "iconSm" },
    narrow: { display: "none" },
    ".player-sheet &": { display: "none" },
  }),
  play: css.class(buttonBase, playExtra),
  playError: css.class(buttonBase, playExtra, errorExtra),
  miniPlay: css.class(buttonBase, playExtra, miniPlace, miniPlayExtra),
  miniPlayError: css.class(buttonBase, playExtra, errorExtra, miniPlace, miniErrorExtra),
  rate: css.class(buttonBase, {
    width: "auto",
    minWidth: "40px",
    padding: "0 8px",
    fontFamily: "mono",
    fontSize: "2xs",
    fontWeight: "semibold",
    fontVariantNumeric: "tabular-nums",
    coarse: { width: "auto", minWidth: "controlLg" },
    ".player-sheet &": {
      display: "inline-grid",
      width: "auto",
      minWidth: "56px",
      height: "controlMd",
      padding: "0 12px",
      borderWidth: "1px",
      borderStyle: "solid",
      borderColor: "border",
      background: "surface2",
    },
  }),
  help: css.class(buttonBase, { coarse: { display: "none" } }),
  idleDevices: css.class(buttonBase, {
    background: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    boxShadow: "var(--shadow-pop)",
  }),
};

const badgeStyles = {
  repeat: css.class({
    position: "absolute",
    top: "-1px",
    right: "-1px",
    padding: "1px 3px",
    borderRadius: "xs",
    background: "accent",
    color: "accentFg",
    fontSize: "2xs",
    fontWeight: "bold",
    lineHeight: 1,
  }),
  count: css.class({
    position: "absolute",
    top: "-1px",
    right: "-2px",
    minWidth: "15px",
    padding: "0 3px",
    borderRadius: "full",
    background: "surface3",
    color: "fgMuted",
    fontFamily: "mono",
    fontSize: "2xs",
    lineHeight: "15px",
    textAlign: "center",
    ".player-btn.active &": { background: "accent", color: "accentFg" },
  }),
};

const rangeBase = {
  flex: "1",
  minWidth: "0",
  height: "16px",
  appearance: "none",
  background: "none",
  cursor: "pointer",
  "&::-webkit-slider-runnable-track": {
    height: "4px",
    borderRadius: "full",
    background: "borderStrong",
  },
  "&::-webkit-slider-thumb": {
    width: "12px",
    height: "12px",
    marginTop: "-4px",
    appearance: "none",
    border: "0",
    borderRadius: "full",
    background: "fg",
    boxShadow: "0 0 0 1px var(--border)",
  },
  "&::-moz-range-track": { height: "4px", borderRadius: "full", background: "borderStrong" },
  "&::-moz-range-thumb": {
    width: "12px",
    height: "12px",
    border: "0",
    borderRadius: "full",
    background: "fg",
  },
  "&:focus-visible": { borderRadius: "full" },
  "&:hover::-webkit-slider-thumb": { background: { hoverFine: "accent" } },
} as const;

export const rangeStyles = {
  overlay: css.class(rangeBase, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    margin: "0",
    opacity: 0,
    "&::-webkit-slider-runnable-track": { background: "transparent" },
    "&::-moz-range-track": { background: "transparent" },
  }),
};

const controlStyles = {
  transport: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1",
    ".player-sheet &": { justifyContent: "space-between", width: "100%" },
  }),
  volumeGroup: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1.5",
    minWidth: "0",
    coarse: { display: "none" },
  }),
  volume: css.class(rangeBase, {
    flex: "none",
    width: "96px",
    maxWidth: "16vw",
    narrow: { width: "76px" },
  }),
};

export const PlayButton = (input: {
  readonly context: PlayerBarContext;
  readonly mini: boolean;
}) => {
  const snap = input.context.snap;
  const errorClass = input.mini ? buttonStyles.miniPlayError : buttonStyles.playError;
  const playClass = input.mini ? buttonStyles.miniPlay : buttonStyles.play;
  const placeClass = input.mini && "player-btn--mini";
  return () =>
    snap().status === "error"
      ? h.button(
          {
            type: "button",
            class: [`player-btn player-btn--play player-btn--error ${errorClass}`, placeClass],
            "aria-label": t("player.retry"),
            title: t("player.retry"),
            onClick: () => {
              retry();
            },
          },
          SvgIcon(errorIcon),
        )
      : h.button(
          {
            type: "button",
            class: [
              `player-btn player-btn--play ${playClass}`,
              () => snap().status === "loading" && "loading",
              placeClass,
            ],
            "aria-label": () => (snap().playing ? t("player.pause") : t("player.play")),
            title: () => (snap().playing ? t("player.pause") : t("player.play")),
            "aria-keyshortcuts": () => input.context.ariaShortcut("space"),
            onClick: () => {
              togglePlay();
            },
          },
          () => SvgIcon(snap().playing ? pauseIcon : playIcon),
        );
};

export const NextButton = (input: {
  readonly context: PlayerBarContext;
  readonly mini: boolean;
}) => {
  const snap = input.context.snap;
  const hasNext = () => snap().nextTitle !== null || snap().repeat !== "off";
  const nextLabel = () => {
    const title = snap().nextTitle;
    return title === null ? t("player.next") : t("player.nextUp", { title });
  };
  return h.button(
    {
      type: "button",
      class: input.mini
        ? `player-btn player-btn--step player-btn--mini-next ${buttonStyles.miniNext}`
        : `player-btn player-btn--step ${buttonStyles.step}`,
      "aria-disabled": () => (hasNext() ? "false" : "true"),
      "aria-label": nextLabel,
      "aria-keyshortcuts": () => input.context.ariaShortcut("next"),
      title: nextLabel,
      onClick: () => {
        next();
      },
    },
    SvgIcon(nextIcon),
  );
};

export const Transport = (context: PlayerBarContext) => {
  const snap = context.snap;
  return h.div(
    { class: `player-transport ${controlStyles.transport}` },
    h.button(
      {
        type: "button",
        class: [
          `player-btn player-btn--mode ${buttonStyles.mode}`,
          () => snap().shuffle && `active`,
        ],
        "aria-pressed": () => (snap().shuffle ? "true" : "false"),
        "aria-label": t("player.shuffle"),
        "aria-keyshortcuts": () => context.ariaShortcut("shuffle"),
        title: t("player.shuffle"),
        onClick: () => {
          toggleShuffle();
        },
      },
      SvgIcon(shuffleIcon),
    ),
    h.button(
      {
        type: "button",
        class: `player-btn player-btn--step ${buttonStyles.step}`,
        "aria-label": t("player.previous"),
        "aria-keyshortcuts": () => context.ariaShortcut("previous"),
        title: t("player.previous"),
        onClick: () => {
          restartOrPrevious();
        },
      },
      SvgIcon(previousIcon),
    ),
    h.button(
      {
        type: "button",
        class: `player-btn player-btn--skip ${buttonStyles.skip}`,
        "aria-label": t("player.seekBack"),
        title: t("player.seekBack"),
        onClick: () => {
          seekBy(-SkipSeconds);
        },
      },
      SvgIcon(rewindIcon),
    ),
    PlayButton({ context, mini: false }),
    h.button(
      {
        type: "button",
        class: `player-btn player-btn--skip ${buttonStyles.skip}`,
        "aria-label": t("player.seekForward"),
        title: t("player.seekForward"),
        onClick: () => {
          seekBy(SkipSeconds);
        },
      },
      SvgIcon(forwardIcon),
    ),
    NextButton({ context, mini: false }),
    h.button(
      {
        type: "button",
        class: [
          `player-btn player-btn--mode ${buttonStyles.mode}`,
          () => snap().repeat !== "off" && `active`,
        ],
        "aria-pressed": () => (snap().repeat !== "off" ? "true" : "false"),
        "aria-label": () => repeatLabel(snap().repeat),
        "aria-keyshortcuts": () => context.ariaShortcut("repeat"),
        title: () => repeatLabel(snap().repeat),
        onClick: () => {
          cycleRepeat();
        },
      },
      SvgIcon(repeatIcon),
      () =>
        snap().repeat === "one"
          ? h.span({ class: `player-badge ${badgeStyles.repeat}`, "aria-hidden": "true" }, "1")
          : null,
    ),
  );
};

export const RateButton = (context: PlayerBarContext) =>
  h.button(
    {
      type: "button",
      class: [
        `player-btn player-btn--rate ${buttonStyles.rate}`,
        () => context.snap().rate !== 1 && `active`,
      ],
      "aria-label": () => t("player.rateValue", { value: rateNumber(context.snap().rate) }),
      "aria-keyshortcuts": () => context.ariaShortcut("rate"),
      title: t("player.rate"),
      onClick: () => {
        cycleRate();
      },
    },
    () => rateLabel(context.snap().rate),
  );

export const VolumeGroup = (context: PlayerBarContext) => {
  const snap = context.snap;
  const effectiveVolume = () => (snap().muted ? 0 : snap().volume);
  return h.div(
    { class: `player-volume-group ${controlStyles.volumeGroup}` },
    h.button(
      {
        type: "button",
        class: [`player-btn ${buttonStyles.base}`, () => snap().muted && `active`],
        "aria-pressed": () => (snap().muted ? "true" : "false"),
        "aria-label": () => (snap().muted ? t("player.unmute") : t("player.mute")),
        "aria-keyshortcuts": () => context.ariaShortcut("mute"),
        title: () => (snap().muted ? t("player.unmute") : t("player.mute")),
        onClick: () => {
          toggleMute();
        },
      },
      () => SvgIcon(volumeIconOf(snap().muted, snap().volume)),
    ),
    h.input({
      class: `player-range player-volume ${controlStyles.volume}`,
      type: "range",
      min: "0",
      max: () => (snap().volumeBoost ? "2" : "1"),
      step: "0.01",
      "aria-label": t("player.volume"),
      "aria-keyshortcuts": () =>
        [context.ariaShortcut("louder"), context.ariaShortcut("quieter")]
          .filter(Boolean)
          .join(" ") || undefined,
      "aria-valuetext": () =>
        t("player.volumeValue", { value: Math.round(effectiveVolume() * 100) }),
      title: () => t("player.volumeValue", { value: Math.round(effectiveVolume() * 100) }),
      value: () => String(effectiveVolume()),
      onInput: (event) => {
        setVolume(Number(event.currentTarget.value));
      },
    }),
  );
};

export const AddToPlaylistButton = (context: PlayerBarContext) =>
  h.button(
    {
      type: "button",
      class: [
        `player-btn ${buttonStyles.base}`,
        () => context.ui.value().playlistPicker !== null && `active`,
      ],
      "aria-haspopup": "dialog",
      "aria-expanded": () => (context.ui.value().playlistPicker !== null ? "true" : "false"),
      "aria-label": t("track.menu.addToPlaylist"),
      title: t("track.menu.addToPlaylist"),
      onClick: () => {
        const current = context.track();
        if (current !== null) {
          context.ui.send.OpenPlaylistPicker({ trackId: current.trackId, title: current.title });
        }
      },
    },
    SvgIcon(addToPlaylistIcon),
  );

export const queueCountBadge = (count: Accessor<number>) =>
  h.span({ class: `player-btn-badge ${badgeStyles.count}`, "aria-hidden": "true" }, () =>
    String(count()),
  );

export const dividerStyle = css.class({
  width: "1px",
  height: "18px",
  margin: "0 4px",
  flex: "none",
  background: "border",
  coarse: { display: "none" },
});
