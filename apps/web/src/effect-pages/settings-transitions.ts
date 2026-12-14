import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { player, setCrossfadeSeconds, setGapless } from "../lib/player.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
};

const formatCrossfade = (seconds: number): string =>
  seconds <= 0
    ? t("settings.transitions.crossfadeOff")
    : t("settings.transitions.crossfadeSeconds", { seconds: String(seconds) });

export const SettingsTransitions = component(() =>
  Effect.gen(function* () {
    const current = yield* fromStream(player.transitionsChanges(), {
      gapless: player.gapless(),
      crossfadeSeconds: player.crossfadeSeconds(),
    });

    const crossfadeText = computed(() => formatCrossfade(current().crossfadeSeconds));

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "transitions-title",
      },
      h.h3({ id: "transitions-title" }, t("settings.transitions.title")),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.span(t("settings.transitions.gaplessTitle")),
          h.small({ class: ui.muted }, t("settings.transitions.gaplessHint")),
          h.small({ class: ui.muted, role: "status" }, () =>
            current().gapless
              ? t("settings.transitions.gaplessOn")
              : t("settings.transitions.gaplessOff"),
          ),
        ),
        h.button(
          {
            class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
            type: "button",
            onClick: () => setGapless(!current().gapless),
          },
          () =>
            current().gapless
              ? t("settings.transitions.disable")
              : t("settings.transitions.enable"),
        ),
      ),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.label({ for: "crossfade-seconds" }, t("settings.transitions.crossfadeLabel")),
          h.small({ class: ui.muted }, crossfadeText),
        ),
        h.input({
          id: "crossfade-seconds",
          type: "range",
          min: "0",
          max: "12",
          step: "1",
          "aria-label": t("settings.transitions.crossfadeLabel"),
          "aria-valuetext": crossfadeText,
          value: () => String(current().crossfadeSeconds),
          onInput: (event) => {
            const parsed = Number(event.currentTarget.value);
            if (!Number.isFinite(parsed)) return;
            setCrossfadeSeconds(parsed);
          },
        }),
      ),
    );
  }),
);
