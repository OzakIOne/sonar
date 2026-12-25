import { Effect } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { player, setNormalization } from "../lib/player.ts";
import { ToggleSwitch, ui } from "./page-kit.ts";
import { t } from "../lib/locale.ts";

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
        h.span({ class: "title" }, t("settings.normalization.hint")),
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
