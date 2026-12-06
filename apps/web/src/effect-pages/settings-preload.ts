import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  PreloadAheadSchema,
  PreloadUnitSchema,
  clampPreloadAhead,
  maxPreloadValueFor,
  type PreloadAhead,
} from "../lib/player-storage.ts";
import { player, setPreloadAhead } from "../lib/player.ts";

const t = createTranslator("fr");

class CurrentPreloadAhead extends Query.StreamService<CurrentPreloadAhead>()(
  "sonar/web/CurrentPreloadAhead",
  {
    success: PreloadAheadSchema,
    idleTimeToLive: 0,
  },
) {}

const SetPreloadCommand = Command.make(
  "SetPreloadAhead",
  { args: { setting: PreloadAheadSchema } },
  ({ setting }) => Effect.sync(() => setPreloadAhead(setting)).pipe(Effect.as(Component.noop)),
);

const Message = UiSchema.TaggedEnum({
  ChangedUnit: { raw: Schema.String, currentValue: Schema.Number },
  ChangedValue: { raw: Schema.String, unit: Schema.String },
});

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

export const SettingsPreload = Html.component({
  name: "SettingsPreload",
  model: Schema.Struct({}),
  message: Message,
  restore: false,
  queries: { preload: { query: CurrentPreloadAhead, args: () => ({}) } },
})
  .make({
    init: () => ({}),
    update: {
      ChangedUnit: ($, { raw, currentValue }) => {
        const unit = decodePreloadUnit(raw);
        if (Option.isNone(unit)) return $;
        const setting = clampPreloadAhead({ unit: unit.value, value: currentValue });
        return $.run(SetPreloadCommand.make({ setting }));
      },
      ChangedValue: ($, { raw, unit: rawUnit }) => {
        const unit = decodePreloadUnit(rawUnit);
        const parsed = Number(raw);
        if (Option.isNone(unit) || !Number.isFinite(parsed)) return $;
        const setting = clampPreloadAhead({ unit: unit.value, value: parsed });
        return $.run(SetPreloadCommand.make({ setting }));
      },
    },
    view: (h) => {
      const current = AsyncResult.isSuccess(h.queries.preload)
        ? h.queries.preload.value
        : player.preloadAhead();
      const max = maxPreloadValueFor(current.unit);
      const statusText = formatPreloadStatus(current);
      return h.section
        .class("panel settings-subpanel")
        .attr("aria-labelledby", "preload-title")
        .children(
          h.h3.attr("id", "preload-title").children(t("settings.preload.title")),
          h.p.class("muted").children(t("settings.preload.hint")),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.label.attr("for", "preload-unit").children(t("settings.preload.unitLabel")),
              ),
            h.select
              .class("input")
              .attr("id", "preload-unit")
              .attr("aria-label", t("settings.preload.unitLabel"))
              .value(current.unit)
              .on("change", ({ value }) =>
                Message.ChangedUnit({ raw: value, currentValue: current.value }),
              )
              .children(
                h.option.attr("value", "tracks").children(t("settings.preload.unit.tracks")),
                h.option.attr("value", "minutes").children(t("settings.preload.unit.minutes")),
              ),
          ),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.label.attr("for", "preload-value").children(t("settings.preload.valueLabel")),
                h.small.attr("role", "status").children(statusText),
              ),
            h.input
              .attr("id", "preload-value")
              .attr("type", "range")
              .attrs({
                min: "0",
                max: String(max),
                step: "1",
                "aria-label": t("settings.preload.valueLabel"),
                "aria-valuetext": statusText,
              })
              .value(String(current.value))
              .on("input", ({ value }) => Message.ChangedValue({ raw: value, unit: current.unit })),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentPreloadAhead.toLayer(player.preloadAheadChanges)));
