import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import {
  MAX_PRELOAD_MINUTES,
  MAX_PRELOAD_TRACKS,
  clampPreloadAhead,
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

const tracksLabel = (count: number): string =>
  count === 1
    ? t("settings.preload.tracksCountOne")
    : t("settings.preload.tracksCountMany", { count: String(count) });

const minutesLabel = (count: number): string =>
  count === 1
    ? t("settings.preload.minutesCountOne")
    : t("settings.preload.minutesCountMany", { count: String(count) });

const formatPreloadStatus = (setting: PreloadAhead): string => {
  if (setting.tracks <= 0 && setting.minutes <= 0) return t("settings.preload.off");
  if (setting.tracks <= 0) {
    return setting.minutes === 1
      ? t("settings.preload.minutesOne")
      : t("settings.preload.minutesMany", { count: String(setting.minutes) });
  }
  if (setting.minutes <= 0) {
    return setting.tracks === 1
      ? t("settings.preload.tracksOne")
      : t("settings.preload.tracksMany", { count: String(setting.tracks) });
  }
  return t("settings.preload.combined", {
    tracks: tracksLabel(setting.tracks),
    minutes: minutesLabel(setting.minutes),
  });
};

export const SettingsPreload = component(() =>
  Effect.gen(function* () {
    const current = yield* fromStream(player.preloadAheadChanges(), player.preloadAhead());

    const statusText = computed(() => formatPreloadStatus(current()));

    const update = (patch: Partial<PreloadAhead>) => {
      setPreloadAhead(clampPreloadAhead({ ...current(), ...patch }));
    };

    const slider = (options: {
      readonly id: string;
      readonly label: string;
      readonly max: number;
      readonly value: () => number;
      readonly valueText: () => string;
      readonly onChange: (value: number) => void;
    }) =>
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div({ class: `title ${styles.titleCol}` }, h.label({ for: options.id }, options.label)),
        h.input({
          id: options.id,
          type: "range",
          min: "0",
          max: String(options.max),
          step: "1",
          "aria-label": options.label,
          "aria-valuetext": options.valueText,
          value: () => String(options.value()),
          onInput: (event) => {
            const parsed = Number(event.currentTarget.value);
            if (!Number.isFinite(parsed)) return;
            options.onChange(parsed);
          },
        }),
      );

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "preload-title",
      },
      h.h3({ id: "preload-title" }, t("settings.preload.title")),
      h.p({ class: `muted ${ui.muted}` }, t("settings.preload.hint")),
      h.small({ class: ui.muted, role: "status" }, statusText),
      slider({
        id: "preload-tracks",
        label: t("settings.preload.tracksLabel"),
        max: MAX_PRELOAD_TRACKS,
        value: () => current().tracks,
        valueText: () => tracksLabel(current().tracks),
        onChange: (tracks) => update({ tracks }),
      }),
      slider({
        id: "preload-minutes",
        label: t("settings.preload.minutesLabel"),
        max: MAX_PRELOAD_MINUTES,
        value: () => current().minutes,
        valueText: () => minutesLabel(current().minutes),
        onChange: (minutes) => update({ minutes }),
      }),
    );
  }),
);
