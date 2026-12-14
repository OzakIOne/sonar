import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { player, setVolumeBoost } from "../lib/player.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  switchBtn: css.class({
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    width: "40px",
    height: "22px",
    padding: "2px",
    borderRadius: "full",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface3",
    cursor: "pointer",
    flexShrink: 0,
  }),
  switchOn: css.class({
    backgroundColor: "accent",
    borderColor: "accent",
    justifyContent: "flex-end",
  }),
  thumb: css.class({
    display: "block",
    width: "16px",
    height: "16px",
    borderRadius: "full",
    backgroundColor: "fg",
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
        h.button(
          {
            type: "button",
            role: "switch",
            class: ["ui-switch", styles.switchBtn, () => (enabled() ? styles.switchOn : undefined)],
            "aria-checked": () => (enabled() ? "true" : "false"),
            "aria-label": () =>
              enabled() ? t("settings.volumeBoost.disable") : t("settings.volumeBoost.enable"),
            "aria-describedby": "volume-boost-title",
            onClick: () => setVolumeBoost(!enabled()),
          },
          h.span({ class: `ui-switch-thumb ${styles.thumb}` }),
        ),
      ),
    );
  }),
);
