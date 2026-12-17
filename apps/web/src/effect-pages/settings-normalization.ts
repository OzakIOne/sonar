import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { player, setNormalization } from "../lib/player.ts";
import { ToggleSwitch, ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
};

export const SettingsNormalization = component(() =>
  Effect.gen(function* () {
    const enabled = yield* fromStream(player.normalizationChanges(), player.normalization());

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "normalization-title",
      },
      h.h3({ id: "normalization-title" }, t("settings.normalization.title")),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.span(t("settings.normalization.hint")),
          h.small({ class: ui.muted, role: "status" }, () =>
            enabled() ? t("settings.normalization.on") : t("settings.normalization.off"),
          ),
        ),
        ToggleSwitch({
          checked: enabled,
          label: () =>
            enabled() ? t("settings.normalization.disable") : t("settings.normalization.enable"),
          describedBy: "normalization-title",
          onChange: (next) => setNormalization(next),
        }),
      ),
    );
  }),
);
