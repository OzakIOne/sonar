import { Effect, FiberSet } from "effect";
import { h } from "sigil/dom";
import { component, For } from "sigil/render";
import { fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { Toasts, toastTimeoutMs, type ToastTone } from "../lib/toast.ts";
import { t } from "../lib/locale.ts";

const styles = {
  region: css.class({
    position: "fixed",
    right: "4",
    bottom: "calc(var(--player-height) + 16px + var(--safe-bottom))",
    display: "flex",
    flexDirection: "column",
    gap: "2",
    zIndex: 60,
    maxWidth: "min(360px, calc(100vw - 32px))",
    mobile: {
      top: "calc(var(--safe-top) + 60px)",
      bottom: "auto",
      left: "4",
      maxWidth: "none",
    },
  }),
  toast: css.class({
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderRadius: "md",
    padding: "3",
    boxShadow: "pop",
    position: "relative",
    overflow: "hidden",
  }),
  countdown: css.class({
    position: "absolute",
    insetInline: "0",
    bottom: "0",
    height: "2px",
    backgroundColor: "accent",
    opacity: 0.6,
    transformOrigin: "left",
    animation: {
      motionSafe: "sonarToastCountdown var(--toast-duration) linear forwards",
    },
    display: { reducedMotion: "none" },
  }),
  content: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  message: css.class({
    margin: "0",
    fontSize: "sm",
    flex: "1",
  }),
  action: css.class({
    paddingInline: "2",
    paddingBlock: "1",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    color: "accent",
    fontSize: "xs",
    fontWeight: "medium",
    cursor: "pointer",
  }),
  close: css.class({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "controlXs",
    height: "controlXs",
    padding: "0",
    borderRadius: "xs",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fgMuted",
    cursor: "pointer",
    _hover: { color: "fg", backgroundColor: "surface2" },
  }),
};

const closeIcon = () =>
  h.el(
    "svg",
    { viewBox: "0 0 16 16", width: "14", height: "14", "aria-hidden": "true" },
    h.el("path", {
      d: "M4 4l8 8M12 4l-8 8",
      stroke: "currentColor",
      "stroke-width": "1.6",
      "stroke-linecap": "round",
      fill: "none",
    }),
  );

const toneIcon = (tone: ToastTone) => {
  if (tone !== "success" && tone !== "danger") return null;
  const glyph = tone === "success" ? "M5.5 8.2 7.2 9.9 10.6 6.4" : "M8 4.8v3.6M8 11.1h.01";
  return h.el(
    "svg",
    {
      class: `toast-icon toast-icon--${tone}`,
      viewBox: "0 0 16 16",
      width: "16",
      height: "16",
      "aria-hidden": "true",
    },
    h.el("circle", {
      cx: "8",
      cy: "8",
      r: "6.25",
      stroke: "currentColor",
      "stroke-width": "1.4",
      fill: "none",
    }),
    h.el("path", {
      d: glyph,
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      fill: "none",
    }),
  );
};

export const ToastRegion = component(() =>
  Effect.gen(function* () {
    const toasts = yield* Toasts;
    const run = yield* FiberSet.makeRuntime();
    const entries = yield* fromStream(toasts.entries, []);

    return h.div(
      { class: "toast-host" },
      h.div(
        {
          class: `toast-region ${styles.region}`,
          role: "region",
          "aria-label": t("ui.toast.region"),
          "aria-live": "polite",
        },
        For({
          each: entries,
          key: (toast) => toast.id,
          children: (toast) =>
            h.div(
              {
                class: `toast ${styles.toast}`,
                role: "dialog",
                "data-type": toast.tone,
              },
              h.div(
                { class: `toast-content ${styles.content}` },
                toneIcon(toast.tone),
                h.p({ class: `toast-message ${styles.message}` }, toast.message),
                toast.actionLabel !== undefined
                  ? h.button(
                      {
                        type: "button",
                        class: `toast-action ${styles.action}`,
                        onClick: () => void run(toasts.runAction(toast.id)),
                      },
                      toast.actionLabel,
                    )
                  : null,
                h.button(
                  {
                    type: "button",
                    class: `toast-close ${styles.close}`,
                    "aria-label": t("ui.toast.close"),
                    onClick: () => void run(toasts.close(toast.id)),
                  },
                  closeIcon(),
                ),
              ),
              h.div({
                class: `toast-countdown ${styles.countdown}`,
                style: { "--toast-duration": `${toastTimeoutMs}ms` },
                "aria-hidden": "true",
              }),
            ),
        }),
      ),
    );
  }),
);
