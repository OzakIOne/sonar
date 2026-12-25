import { Effect } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { player, setVolumeBoost } from "../lib/player.ts";
import { ToggleSwitch, ui } from "./page-kit.ts";
import { t } from "../lib/locale.ts";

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
        h.span({ class: "title" }, t("settings.volumeBoost.hint")),
        ToggleSwitch({
          checked: enabled,
          name: t("settings.volumeBoost.title"),
          describedBy: "volume-boost-title",
          onChange: (next) => setVolumeBoost(next),
        }),
      ),
    );
  }),
);
