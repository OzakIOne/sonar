import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { onCleanup } from "sigil/signal";
import { css } from "../design.ts";
import { setRate } from "../lib/player.ts";
import { MAX_RATE, MIN_RATE, PRESET_RATES, RATE_STEP } from "../lib/player-storage.ts";
import { SvgIcon } from "./page-kit.ts";
import { buttonBase, type PlayerBarContext, rangeBase } from "./player-controls.ts";
import { minusIcon, plusIcon } from "./player-icons.ts";
import { rateLabel, rateNumber } from "./player-snapshot.ts";

const t = createTranslator("fr");

const rateMenuMachine = valueMachine({
  name: "player-rate",
  schema: Schema.Struct({ open: Schema.Boolean }),
  initial: { open: false },
  events: {
    Toggle: {},
    Close: {},
  },
  on: {
    Toggle: (state) => ({ ...state, open: !state.open }),
    Close: (state) => ({ ...state, open: false }),
  },
});

const styles = {
  wrap: css.class({
    position: "relative",
    display: "inline-flex",
    flex: "none",
  }),
  trigger: css.class(buttonBase, {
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
  menu: css.class({
    position: "absolute",
    right: "0",
    bottom: "calc(100% + 8px)",
    zIndex: "var(--z-popover)",
    display: "grid",
    gap: "1.5",
    width: "min(224px, calc(100vw - 24px))",
    maxHeight: "min(340px, 62dvh)",
    padding: "2",
    overflowY: "auto",
    overscrollBehavior: "contain",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    background: "surfaceOverlay",
    boxShadow: "var(--shadow-pop)",
    transformOrigin: "bottom right",
    animation: {
      motionSafe: "sonarPanelIn var(--dur-pop) var(--ease-out)",
      reducedMotion: "sonarFadeIn var(--dur-pop) var(--ease-out)",
    },
    forcedColors: { border: "1px solid CanvasText" },
  }),
  presets: css.class({
    display: "grid",
    gap: "0.5",
  }),
  preset: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-start",
    width: "full",
    paddingInline: "2",
    paddingBlock: "1.5",
    borderRadius: "xs",
    borderWidth: "0",
    background: "transparent",
    color: "fg",
    fontFamily: "mono",
    fontSize: "sm",
    fontVariantNumeric: "tabular-nums",
    textAlign: "left",
    cursor: "pointer",
    "&:hover": { color: { hoverFine: "fg" }, background: { hoverFine: "surface2" } },
    "&.selected": { color: "accent", fontWeight: "semibold", background: "accentSoft" },
    "&.selected:hover": { color: { hoverFine: "accent" } },
    coarse: { paddingBlock: "2.5" },
  }),
  separator: css.class({
    height: "1px",
    background: "borderSubtle",
  }),
  tune: css.class({
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "1.5",
    paddingInline: "1",
  }),
  value: css.class({
    gridColumn: "1 / -1",
    color: "fgMuted",
    fontFamily: "mono",
    fontSize: "2xs",
    fontVariantNumeric: "tabular-nums",
    textAlign: "center",
  }),
  step: css.class({
    display: "inline-grid",
    placeItems: "center",
    width: "controlXs",
    height: "controlXs",
    flex: "none",
    borderRadius: "sm",
    color: "fgMuted",
    "& .icon": { width: "13px", height: "13px" },
    "&:hover": { color: { hoverFine: "fg" }, background: { hoverFine: "surface2" } },
    '&[aria-disabled="true"]': { opacity: 0.4 },
    coarse: { width: "controlMd", height: "controlMd" },
  }),
  range: css.class(rangeBase, {
    flex: "none",
    height: "14px",
  }),
};

export const RateMenu = component((context: PlayerBarContext) =>
  Effect.gen(function* () {
    const state = yield* useMachine(rateMenuMachine);
    const snap = context.snap;
    const open = () => state.value().open;
    const atMin = () => snap().rate <= MIN_RATE;
    const atMax = () => snap().rate >= MAX_RATE;

    const doc = globalThis.document;
    if (doc !== undefined) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || !open()) return;
        state.send.Close();
      };
      const onClick = (event: MouseEvent) => {
        if (!open()) return;
        const target = event.target;
        if (target instanceof Element && target.closest(".player-rate-wrap") !== null) return;
        state.send.Close();
      };
      doc.addEventListener("keydown", onKeyDown);
      doc.addEventListener("click", onClick);
      onCleanup(() => {
        doc.removeEventListener("keydown", onKeyDown);
        doc.removeEventListener("click", onClick);
      });
    }

    const choosePreset = (preset: number) => {
      setRate(preset);
      state.send.Close();
    };

    const step = (delta: number) => setRate(snap().rate + delta);

    return h.div(
      { class: `player-rate-wrap ${styles.wrap}` },
      h.button(
        {
          type: "button",
          class: [
            `player-btn player-btn--rate ${styles.trigger}`,
            () => snap().rate !== 1 && `active`,
          ],
          "aria-haspopup": "dialog",
          "aria-expanded": () => (open() ? "true" : "false"),
          "aria-label": () => t("player.rateValue", { value: rateNumber(snap().rate) }),
          "aria-keyshortcuts": () => context.ariaShortcut("rate"),
          title: t("player.rate"),
          onClick: () => state.send.Toggle(),
        },
        () => rateLabel(snap().rate),
      ),
      Show({
        when: open,
        children: () =>
          h.div(
            {
              class: `player-rate-menu ${styles.menu}`,
              role: "dialog",
              "aria-label": t("player.rate"),
            },
            h.div(
              {
                class: `player-rate-presets ${styles.presets}`,
                role: "group",
                "aria-label": t("player.ratePresets"),
              },
              ...PRESET_RATES.map((preset) =>
                h.button(
                  {
                    type: "button",
                    class: [
                      `player-rate-preset ${styles.preset}`,
                      () => snap().rate === preset && `selected`,
                    ],
                    "aria-pressed": () => (snap().rate === preset ? "true" : "false"),
                    onClick: () => choosePreset(preset),
                  },
                  rateLabel(preset),
                ),
              ),
            ),
            h.div({ class: `player-rate-separator ${styles.separator}`, "aria-hidden": "true" }),
            h.div(
              { class: `player-rate-tune ${styles.tune}` },
              h.span({ class: `player-rate-value ${styles.value}` }, () => rateLabel(snap().rate)),
              h.button(
                {
                  type: "button",
                  class: `player-rate-step ${styles.step}`,
                  "aria-label": t("player.rateSlower"),
                  "aria-disabled": () => (atMin() ? "true" : "false"),
                  onClick: () => {
                    if (!atMin()) step(-RATE_STEP);
                  },
                },
                SvgIcon(minusIcon),
              ),
              h.input({
                class: `player-rate-range ${styles.range}`,
                type: "range",
                min: String(MIN_RATE),
                max: String(MAX_RATE),
                step: String(RATE_STEP),
                "aria-label": t("player.rate"),
                "aria-valuetext": () => t("player.rateValue", { value: rateNumber(snap().rate) }),
                value: () => String(snap().rate),
                onInput: (event) => {
                  setRate(Number(event.currentTarget.value));
                },
              }),
              h.button(
                {
                  type: "button",
                  class: `player-rate-step ${styles.step}`,
                  "aria-label": t("player.rateFaster"),
                  "aria-disabled": () => (atMax() ? "true" : "false"),
                  onClick: () => {
                    if (!atMax()) step(RATE_STEP);
                  },
                },
                SvgIcon(plusIcon),
              ),
            ),
          ),
      }),
    );
  }),
);
