import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Switch } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { player, setVolumeBoost } from "../lib/player.ts";

const t = createTranslator("fr");

class CurrentVolumeBoost extends Query.StreamService<CurrentVolumeBoost>()(
  "sonar/web/CurrentVolumeBoost",
  {
    success: Schema.Boolean,
    idleTimeToLive: 0,
  },
) {}

const ToggleVolumeBoost = Command.make(
  "ToggleVolumeBoost",
  { args: { enabled: Schema.Boolean } },
  ({ enabled }) => Effect.sync(() => setVolumeBoost(enabled)).pipe(Effect.as(Component.noop)),
);

const Message = UiSchema.TaggedEnum({
  ClickedToggle: { enabled: Schema.Boolean },
});

export const SettingsVolumeBoost = Html.component({
  name: "SettingsVolumeBoost",
  model: Schema.Struct({}),
  message: Message,
  restore: false,
  queries: { boost: { query: CurrentVolumeBoost, args: () => ({}) } },
})
  .make({
    init: () => ({}),
    update: {
      ClickedToggle: ($, { enabled }) => $.run(ToggleVolumeBoost.make({ enabled: !enabled })),
    },
    view: (h) => {
      const enabled = AsyncResult.isSuccess(h.queries.boost)
        ? h.queries.boost.value
        : player.volumeBoost();
      return h.section
        .class("panel settings-subpanel")
        .attr("aria-labelledby", "volume-boost-title")
        .children(
          h.h3.attr("id", "volume-boost-title").children(t("settings.volumeBoost.title")),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.span(t("settings.volumeBoost.hint")),
                h.small
                  .attr("role", "status")
                  .children(enabled ? t("settings.volumeBoost.on") : t("settings.volumeBoost.off")),
              ),
            Switch(h, {
              props: { checked: enabled },
              onToggle: () => Message.ClickedToggle({ enabled }),
              view: (parts) =>
                parts
                  .root(
                    h.button
                      .class("ui-switch")
                      .attr(
                        "aria-label",
                        enabled
                          ? t("settings.volumeBoost.disable")
                          : t("settings.volumeBoost.enable"),
                      )
                      .attr("aria-describedby", "volume-boost-title"),
                  )
                  .children(parts.thumb(h.span.class("ui-switch-thumb"))),
            }),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentVolumeBoost.toLayer(player.volumeBoostChanges)));
