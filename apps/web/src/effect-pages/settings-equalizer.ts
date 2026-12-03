import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  BUILTIN_EQUALIZER_PRESETS,
  EQUALIZER_FREQUENCIES,
  EQUALIZER_MAX_DB,
  EQUALIZER_MIN_DB,
  EqualizerPresetName,
  EqualizerStateSchema,
  detectEqualizerPreset,
  formatFrequency,
  formatGainDb,
  type BuiltinEqualizerPreset,
} from "../lib/equalizer.ts";
import {
  applyEqualizerPreset,
  player,
  resetEqualizer,
  setEqualizerBand,
  setEqualizerEnabled,
} from "../lib/player.ts";

const t = createTranslator("fr");

class CurrentEqualizer extends Query.StreamService<CurrentEqualizer>()(
  "sonar/web/CurrentEqualizer",
  {
    success: EqualizerStateSchema,
    idleTimeToLive: 0,
  },
) {}

const ToggleEqualizer = Command.make(
  "ToggleEqualizer",
  { args: { enabled: Schema.Boolean } },
  ({ enabled }) => Effect.sync(() => setEqualizerEnabled(enabled)).pipe(Effect.as(Component.noop)),
);

const SetEqualizerBandCommand = Command.make(
  "SetEqualizerBand",
  { args: { index: Schema.Number, gain: Schema.Number } },
  ({ index, gain }) =>
    Effect.sync(() => setEqualizerBand(index, gain)).pipe(Effect.as(Component.noop)),
);

const ApplyEqualizerPresetCommand = Command.make(
  "ApplyEqualizerPreset",
  { args: { preset: EqualizerPresetName } },
  ({ preset }) =>
    Effect.sync(() => {
      if (preset !== "custom") applyEqualizerPreset(preset);
    }).pipe(Effect.as(Component.noop)),
);

const ResetEqualizerCommand = Command.make("ResetEqualizer", {}, () =>
  Effect.sync(() => resetEqualizer()).pipe(Effect.as(Component.noop)),
);

const Message = UiSchema.TaggedEnum({
  ClickedToggle: { enabled: Schema.Boolean },
  ChangedPreset: { preset: Schema.String },
  ChangedBand: { index: Schema.Number, raw: Schema.String },
  ClickedReset: {},
});

const presetLabel = (preset: typeof EqualizerPresetName.Type): string => {
  switch (preset) {
    case "flat":
      return t("settings.equalizer.preset.flat");
    case "bass":
      return t("settings.equalizer.preset.bass");
    case "vocal":
      return t("settings.equalizer.preset.vocal");
    case "treble":
      return t("settings.equalizer.preset.treble");
    case "night":
      return t("settings.equalizer.preset.night");
    case "custom":
      return t("settings.equalizer.preset.custom");
  }
};

const isBuiltinPreset = (value: string): value is BuiltinEqualizerPreset =>
  BUILTIN_EQUALIZER_PRESETS.some((preset) => preset === value);

export const SettingsEqualizer = Html.component({
  name: "SettingsEqualizer",
  model: Schema.Struct({}),
  message: Message,
  restore: false,
  queries: { equalizer: { query: CurrentEqualizer, args: () => ({}) } },
})
  .make({
    init: () => ({}),
    update: {
      ClickedToggle: ($, { enabled }) => $.run(ToggleEqualizer.make({ enabled: !enabled })),
      ChangedPreset: ($, { preset }) =>
        isBuiltinPreset(preset) ? $.run(ApplyEqualizerPresetCommand.make({ preset })) : $,
      ChangedBand: ($, { index, raw }) => {
        const gain = Number(raw);
        if (!Number.isFinite(gain)) return $;
        return $.run(SetEqualizerBandCommand.make({ index, gain }));
      },
      ClickedReset: ($) => $.run(ResetEqualizerCommand.make({})),
    },
    view: (h) => {
      const state = AsyncResult.isSuccess(h.queries.equalizer)
        ? h.queries.equalizer.value
        : player.equalizer();
      const preset = detectEqualizerPreset(state.bands);
      return h.section
        .class("panel settings-subpanel")
        .attr("aria-labelledby", "equalizer-title")
        .children(
          h.h3.attr("id", "equalizer-title").children(t("settings.equalizer.title")),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.span(t("settings.equalizer.hint")),
                h.small
                  .attr("role", "status")
                  .children(
                    state.enabled ? t("settings.equalizer.on") : t("settings.equalizer.off"),
                  ),
              ),
            h.button
              .class("btn btn-secondary btn-sm")
              .attr("type", "button")
              .on("click", Message.ClickedToggle({ enabled: state.enabled }))
              .children(
                state.enabled ? t("settings.equalizer.disable") : t("settings.equalizer.enable"),
              ),
          ),
          h.div.class("inline-form").children(
            h.label.attr("for", "equalizer-preset").children(t("settings.equalizer.preset")),
            h.select
              .class("input")
              .attr("id", "equalizer-preset")
              .value(preset)
              .on("change", ({ value }) => Message.ChangedPreset({ preset: value }))
              .children(
                ...BUILTIN_EQUALIZER_PRESETS.map((name) =>
                  h.option.attr("value", name).children(presetLabel(name)),
                ),
                preset === "custom" &&
                  h.option.attr("value", "custom").children(presetLabel("custom")),
              ),
            h.button
              .class("btn btn-ghost btn-sm")
              .attr("type", "button")
              .on("click", Message.ClickedReset())
              .children(t("settings.equalizer.reset")),
          ),
          h.div.class("settings-eq-bands").children(
            ...EQUALIZER_FREQUENCIES.map((frequency, index) => {
              const gain = state.bands[index] ?? 0;
              const freqLabel = formatFrequency(frequency);
              const gainLabel = formatGainDb(gain);
              const id = `equalizer-band-${frequency}`;
              return h.div.class("settings-eq-band").children(
                h.label.attr("for", id).children(freqLabel),
                h.input
                  .attr("id", id)
                  .attr("type", "range")
                  .attrs({
                    min: String(EQUALIZER_MIN_DB),
                    max: String(EQUALIZER_MAX_DB),
                    step: "0.5",
                    "aria-label": t("settings.equalizer.bandLabel", { freq: freqLabel }),
                    "aria-valuetext": t("settings.equalizer.bandValue", {
                      freq: freqLabel,
                      gain: gainLabel,
                    }),
                  })
                  .value(String(gain))
                  .on("input", ({ value }) => Message.ChangedBand({ index, raw: value })),
                h.span.class("settings-eq-value").children(gainLabel),
              );
            }),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentEqualizer.toLayer(player.equalizerChanges)));
