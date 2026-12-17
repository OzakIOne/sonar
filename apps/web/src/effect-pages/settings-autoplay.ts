import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { css } from "../design.ts";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { player, setAutoplay } from "../lib/player.ts";
import { ToggleSwitch, ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
};

export const SettingsAutoplay = component(() =>
  Effect.gen(function* () {
    const enabled = yield* fromStream(player.autoplayChanges(), player.autoplay());

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "autoplay-title",
      },
      h.h3({ id: "autoplay-title" }, t("settings.autoplay.title")),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.span(t("settings.autoplay.hint")),
          h.small({ class: ui.muted, role: "status" }, () =>
            enabled() ? t("settings.autoplay.on") : t("settings.autoplay.off"),
          ),
        ),
        ToggleSwitch({
          checked: enabled,
          label: () => (enabled() ? t("settings.autoplay.disable") : t("settings.autoplay.enable")),
          describedBy: "autoplay-title",
          onChange: (next) => setAutoplay(next),
        }),
      ),
    );
  }),
);
