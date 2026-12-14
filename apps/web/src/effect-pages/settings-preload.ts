import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import {
  PreloadUnitSchema,
  clampPreloadAhead,
  maxPreloadValueFor,
  type PreloadAhead,
} from "../lib/player-storage.ts";
import { player, setPreloadAhead } from "../lib/player.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
};

const decodePreloadUnit = Schema.decodeUnknownOption(PreloadUnitSchema);

const formatPreloadStatus = (setting: PreloadAhead): string => {
  if (setting.value <= 0) return t("settings.preload.off");
  if (setting.unit === "minutes") {
    return setting.value === 1
      ? t("settings.preload.minutesOne")
      : t("settings.preload.minutesMany", { count: String(setting.value) });
  }
  return setting.value === 1
    ? t("settings.preload.tracksOne")
    : t("settings.preload.tracksMany", { count: String(setting.value) });
};

export const SettingsPreload = component(() =>
  Effect.gen(function* () {
    const current = yield* fromStream(player.preloadAheadChanges(), player.preloadAhead());

    const max = computed(() => maxPreloadValueFor(current().unit));
    const statusText = computed(() => formatPreloadStatus(current()));

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "preload-title",
      },
      h.h3({ id: "preload-title" }, t("settings.preload.title")),
      h.p({ class: `muted ${ui.muted}` }, t("settings.preload.hint")),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.label({ for: "preload-unit" }, t("settings.preload.unitLabel")),
        ),
        h.select(
          {
            class: `input ${ui.select}`,
            id: "preload-unit",
            "aria-label": t("settings.preload.unitLabel"),
            value: () => current().unit,
            onChange: (event) => {
              const unit = decodePreloadUnit(event.currentTarget.value);
              if (Option.isNone(unit)) return;
              setPreloadAhead(clampPreloadAhead({ unit: unit.value, value: current().value }));
            },
          },
          h.option({ value: "tracks" }, t("settings.preload.unit.tracks")),
          h.option({ value: "minutes" }, t("settings.preload.unit.minutes")),
        ),
      ),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.label({ for: "preload-value" }, t("settings.preload.valueLabel")),
          h.small({ class: ui.muted, role: "status" }, statusText),
        ),
        h.input({
          id: "preload-value",
          type: "range",
          min: "0",
          max: () => String(max()),
          step: "1",
          "aria-label": t("settings.preload.valueLabel"),
          "aria-valuetext": statusText,
          value: () => String(current().value),
          onInput: (event) => {
            const parsed = Number(event.currentTarget.value);
            if (!Number.isFinite(parsed)) return;
            setPreloadAhead(clampPreloadAhead({ unit: current().unit, value: parsed }));
          },
        }),
      ),
    );
  }),
);
