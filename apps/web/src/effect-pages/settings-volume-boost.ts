import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { player, setVolumeBoost } from "../lib/player.ts";
import { ToggleSwitch, ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
};

export const SettingsVolumeBoost = component(() =>
  Effect.gen(function* () {
    const enabled = yield* fromStream(player.volumeBoostChanges(), player.volumeBoost());

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "volume-boost-title",
      },
      h.h3({ id: "volume-boost-title" }, t("settings.volumeBoost.title")),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.span(t("settings.volumeBoost.hint")),
          h.small({ class: ui.muted, role: "status" }, () =>
            enabled() ? t("settings.volumeBoost.on") : t("settings.volumeBoost.off"),
          ),
        ),
        ToggleSwitch({
          checked: enabled,
          label: () =>
            enabled() ? t("settings.volumeBoost.disable") : t("settings.volumeBoost.enable"),
          describedBy: "volume-boost-title",
          onChange: (next) => setVolumeBoost(next),
        }),
      ),
    );
  }),
);
