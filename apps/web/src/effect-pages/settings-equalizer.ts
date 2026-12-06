import { Command, Component, Mount, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { areaY, barY, defineChart, dot, lineY, mountChart, ruleY } from "@tanstack/charts";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { Effect, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { buildSvgEqGeometry, smoothEqCurve } from "../lib/equalizer-curve.ts";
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

const EQ_PLOT_HEIGHT = 180;
const EQ_PLOT_PADDING_Y = 12;
const EQ_SVG_WIDTH = 1000;

const EqualizerRenderer = Schema.Literals(["tanstack", "svg"]);

interface EqDatum {
  readonly freq: string;
  readonly gain: number;
}

const buildTanStackChartOptions = (args: {
  readonly bands: ReadonlyArray<number>;
  readonly enabled: boolean;
}) => {
  const rows: ReadonlyArray<EqDatum> = EQUALIZER_FREQUENCIES.map((frequency, index) => ({
    freq: formatFrequency(frequency),
    gain: args.bands[index] ?? 0,
  }));
  const accent = args.enabled ? "var(--accent)" : "var(--fg-subtle)";
  const definition = defineChart({
    keyboard: false,
    margin: { top: EQ_PLOT_PADDING_Y, right: 0, bottom: EQ_PLOT_PADDING_Y, left: 0 },
    marks: [
      ruleY([0], {
        stroke: "var(--border-strong, var(--border))",
        strokeWidth: 1,
        strokeDasharray: "3 3",
      }),
      barY(rows, {
        id: "eq-bars",
        x: "freq",
        y: "gain",
        y1: 0,
        maxThickness: 10,
        radius: 5,
        fill: accent,
        fillOpacity: 0.28,
      }),
      areaY(rows, {
        id: "eq-area",
        x: "freq",
        y: "gain",
        y1: 0,
        fill: accent,
        fillOpacity: 0.14,
        curve: smoothEqCurve,
      }),
      lineY(rows, {
        id: "eq-line",
        x: "freq",
        y: "gain",
        stroke: accent,
        strokeWidth: 2.5,
        lineCap: "round",
        lineJoin: "round",
        curve: smoothEqCurve,
      }),
      dot(rows, {
        id: "eq-dots",
        x: "freq",
        y: "gain",
        r: 4.5,
        fill: "var(--surface-1)",
        stroke: accent,
        strokeWidth: 2,
      }),
    ],
    scales: {
      x: {
        scale: () => scaleBand<string>().padding(0),
        axis: false,
      },
      y: {
        scale: scaleLinear,
        domain: [EQUALIZER_MIN_DB, EQUALIZER_MAX_DB],
        grid: true,
        axis: false,
      },
    },
  });

  return {
    definition,
    height: EQ_PLOT_HEIGHT,
    initialWidth: 640,
    ariaLabel: t("settings.equalizer.chartLabel"),
  };
};

export const MountEqChart = Mount.make(
  "MountEqChart",
  { args: { bands: Schema.Array(Schema.Number), enabled: Schema.Boolean } },
  (container: HTMLDivElement, initial, changes) =>
    Effect.scoped(
      Effect.acquireRelease(
        Effect.sync(() => mountChart(container, buildTanStackChartOptions(initial))),
        (host) => Effect.sync(() => host.destroy()),
      ).pipe(
        Effect.flatMap((host) =>
          Stream.runForEach(changes, (next) =>
            Effect.sync(() => host.update(buildTanStackChartOptions(next))),
          ),
        ),
      ),
    ).pipe(Effect.as(Component.noop)),
);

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
  SelectedRenderer: { renderer: EqualizerRenderer },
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
  model: Schema.Struct({
    renderer: EqualizerRenderer,
  }),
  message: Message,
  restore: false,
  queries: { equalizer: { query: CurrentEqualizer, args: () => ({}) } },
})
  .make({
    init: () => ({ renderer: "tanstack" as const }),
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
      SelectedRenderer: ($, { renderer }) => $.evolve({ renderer }),
    },
    view: (h, model) => {
      const state = AsyncResult.isSuccess(h.queries.equalizer)
        ? h.queries.equalizer.value
        : player.equalizer();
      const preset = detectEqualizerPreset(state.bands);
      const svgGeometry = buildSvgEqGeometry(state.bands, {
        width: EQ_SVG_WIDTH,
        height: EQ_PLOT_HEIGHT,
        paddingY: EQ_PLOT_PADDING_Y,
      });

      const graphicLayer =
        model.renderer === "tanstack"
          ? h.div
              .key("eq-tanstack")
              .class("settings-eq-canvas settings-eq-tanstack")
              .attr("aria-hidden", "true")
              .onMount(MountEqChart({ bands: state.bands, enabled: state.enabled }))
          : h.svg
              .key("eq-svg")
              .class("settings-eq-canvas settings-eq-svg")
              .attr("aria-hidden", "true")
              .attrs({
                viewBox: `0 0 ${svgGeometry.width} ${svgGeometry.height}`,
                preserveAspectRatio: "none",
              })
              .children(
                ...svgGeometry.gridYs.map((y, idx) =>
                  h.line
                    .key(`grid-${idx}`)
                    .class(y === svgGeometry.zeroY ? "settings-eq-zero" : "settings-eq-grid")
                    .attrs({
                      x1: "0",
                      x2: String(svgGeometry.width),
                      y1: String(y),
                      y2: String(y),
                    }),
                ),
                ...svgGeometry.nodes.map((node) =>
                  h.rect
                    .key(`bar-${node.frequency}`)
                    .class("settings-eq-bar")
                    .attrs({
                      x: String(node.bar.x),
                      y: String(node.bar.y),
                      width: String(node.bar.width),
                      height: String(node.bar.height),
                      rx: "4",
                    }),
                ),
                h.path.class("settings-eq-area").attr("d", svgGeometry.areaPath),
                h.path.class("settings-eq-line").attr("d", svgGeometry.linePath),
                ...svgGeometry.nodes.map((node) =>
                  h.circle
                    .key(`dot-${node.frequency}`)
                    .class("settings-eq-dot")
                    .attrs({
                      cx: String(node.cx),
                      cy: String(node.cy),
                      r: "5",
                    }),
                ),
              );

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
          h.div.class("settings-eq-toolbar").children(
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
            h.div
              .class("settings-eq-switcher")
              .attr("role", "group")
              .attr("aria-label", t("settings.equalizer.view.label"))
              .children(
                h.button
                  .attr("type", "button")
                  .class(
                    "btn btn-sm",
                    model.renderer === "tanstack" ? "btn-secondary" : "btn-ghost",
                  )
                  .attr("aria-pressed", model.renderer === "tanstack" ? "true" : "false")
                  .on("click", Message.SelectedRenderer({ renderer: "tanstack" }))
                  .children(t("settings.equalizer.view.tanstack")),
                h.button
                  .attr("type", "button")
                  .class("btn btn-sm", model.renderer === "svg" ? "btn-secondary" : "btn-ghost")
                  .attr("aria-pressed", model.renderer === "svg" ? "true" : "false")
                  .on("click", Message.SelectedRenderer({ renderer: "svg" }))
                  .children(t("settings.equalizer.view.svg")),
              ),
          ),
          h.div
            .class("settings-eq-rack")
            .attr("data-disabled", state.enabled ? undefined : "true")
            .attr("data-renderer", model.renderer)
            .children(
              h.div
                .class("settings-eq-gutter")
                .attr("aria-hidden", "true")
                .children(h.span("+12 dB"), h.span("0 dB"), h.span("-12 dB")),
              h.div.class("settings-eq-board").children(
                h.div.class("settings-eq-values").children(
                  ...EQUALIZER_FREQUENCIES.map((frequency, index) => {
                    const gain = state.bands[index] ?? 0;
                    return h.span
                      .key(`val-${frequency}`)
                      .class("settings-eq-value")
                      .children(formatGainDb(gain));
                  }),
                ),
                h.div.class("settings-eq-stage").children(
                  graphicLayer,
                  h.div.class("settings-eq-faders").children(
                    ...EQUALIZER_FREQUENCIES.map((frequency, index) => {
                      const gain = state.bands[index] ?? 0;
                      const freqLabel = formatFrequency(frequency);
                      const gainLabel = formatGainDb(gain);
                      const id = `equalizer-band-${frequency}`;
                      return h.div
                        .key(`fader-${frequency}`)
                        .class("settings-eq-fader")
                        .children(
                          h.input
                            .class("settings-eq-slider")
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
                            .on("input", ({ value }) => Message.ChangedBand({ index, raw: value }))
                            .on("dblclick", Message.ChangedBand({ index, raw: "0" })),
                        );
                    }),
                  ),
                ),
                h.div.class("settings-eq-labels").children(
                  ...EQUALIZER_FREQUENCIES.map((frequency) => {
                    const freqLabel = formatFrequency(frequency);
                    const id = `equalizer-band-${frequency}`;
                    return h.label
                      .key(`label-${frequency}`)
                      .class("settings-eq-freq")
                      .attr("for", id)
                      .children(freqLabel);
                  }),
                ),
              ),
            ),
        );
    },
  })
  .pipe(Component.provide(CurrentEqualizer.toLayer(player.equalizerChanges)));
