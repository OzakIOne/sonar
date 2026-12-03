import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { player, setCrossfadeSeconds, setGapless } from "../lib/player.ts";

const t = createTranslator("fr");

const TransitionsSchema = Schema.Struct({
  gapless: Schema.Boolean,
  crossfadeSeconds: Schema.Number,
});

class CurrentTransitions extends Query.StreamService<CurrentTransitions>()(
  "sonar/web/CurrentTransitions",
  {
    success: TransitionsSchema,
    idleTimeToLive: 0,
  },
) {}

const ToggleGaplessCommand = Command.make(
  "ToggleGapless",
  { args: { enabled: Schema.Boolean } },
  ({ enabled }) => Effect.sync(() => setGapless(enabled)).pipe(Effect.as(Component.noop)),
);

const SetCrossfadeCommand = Command.make(
  "SetCrossfade",
  { args: { seconds: Schema.Number } },
  ({ seconds }) => Effect.sync(() => setCrossfadeSeconds(seconds)).pipe(Effect.as(Component.noop)),
);

const Message = UiSchema.TaggedEnum({
  ClickedToggleGapless: { enabled: Schema.Boolean },
  ChangedCrossfade: { raw: Schema.String },
});

const formatCrossfade = (seconds: number): string =>
  seconds <= 0
    ? t("settings.transitions.crossfadeOff")
    : t("settings.transitions.crossfadeSeconds", { seconds: String(seconds) });

export const SettingsTransitions = Html.component({
  name: "SettingsTransitions",
  model: Schema.Struct({}),
  message: Message,
  restore: false,
  queries: { transitions: { query: CurrentTransitions, args: () => ({}) } },
})
  .make({
    init: () => ({}),
    update: {
      ClickedToggleGapless: ($, { enabled }) =>
        $.run(ToggleGaplessCommand.make({ enabled: !enabled })),
      ChangedCrossfade: ($, { raw }) => {
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) return $;
        return $.run(SetCrossfadeCommand.make({ seconds: parsed }));
      },
    },
    view: (h) => {
      const current = AsyncResult.isSuccess(h.queries.transitions)
        ? h.queries.transitions.value
        : { gapless: player.gapless(), crossfadeSeconds: player.crossfadeSeconds() };
      const crossfadeText = formatCrossfade(current.crossfadeSeconds);
      return h.section
        .class("panel settings-subpanel")
        .attr("aria-labelledby", "transitions-title")
        .children(
          h.h3.attr("id", "transitions-title").children(t("settings.transitions.title")),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.span(t("settings.transitions.gaplessTitle")),
                h.small(t("settings.transitions.gaplessHint")),
                h.small
                  .attr("role", "status")
                  .children(
                    current.gapless
                      ? t("settings.transitions.gaplessOn")
                      : t("settings.transitions.gaplessOff"),
                  ),
              ),
            h.button
              .class("btn btn-secondary btn-sm")
              .attr("type", "button")
              .on("click", Message.ClickedToggleGapless({ enabled: current.gapless }))
              .children(
                current.gapless
                  ? t("settings.transitions.disable")
                  : t("settings.transitions.enable"),
              ),
          ),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.label
                  .attr("for", "crossfade-seconds")
                  .children(t("settings.transitions.crossfadeLabel")),
                h.small.children(crossfadeText),
              ),
            h.input
              .attr("id", "crossfade-seconds")
              .attr("type", "range")
              .attrs({
                min: "0",
                max: "12",
                step: "1",
                "aria-label": t("settings.transitions.crossfadeLabel"),
                "aria-valuetext": crossfadeText,
              })
              .value(String(current.crossfadeSeconds))
              .on("input", ({ value }) => Message.ChangedCrossfade({ raw: value })),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentTransitions.toLayer(player.transitionsChanges)));
