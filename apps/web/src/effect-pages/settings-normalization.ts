import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Switch } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { player, setNormalization } from "../lib/player.ts";

const t = createTranslator("fr");

class CurrentNormalization extends Query.StreamService<CurrentNormalization>()(
  "sonar/web/CurrentNormalization",
  {
    success: Schema.Boolean,
    idleTimeToLive: 0,
  },
) {}

const ToggleNormalization = Command.make(
  "ToggleNormalization",
  { args: { enabled: Schema.Boolean } },
  ({ enabled }) => Effect.sync(() => setNormalization(enabled)).pipe(Effect.as(Component.noop)),
);

const Message = UiSchema.TaggedEnum({
  ClickedToggle: { enabled: Schema.Boolean },
});

export const SettingsNormalization = Html.component({
  name: "SettingsNormalization",
  model: Schema.Struct({}),
  message: Message,
  restore: false,
  queries: { normalization: { query: CurrentNormalization, args: () => ({}) } },
})
  .make({
    init: () => ({}),
    update: {
      ClickedToggle: ($, { enabled }) => $.run(ToggleNormalization.make({ enabled: !enabled })),
    },
    view: (h) => {
      const enabled = AsyncResult.isSuccess(h.queries.normalization)
        ? h.queries.normalization.value
        : player.normalization();
      return h.section
        .class("panel settings-subpanel")
        .attr("aria-labelledby", "normalization-title")
        .children(
          h.h3.attr("id", "normalization-title").children(t("settings.normalization.title")),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.span(t("settings.normalization.hint")),
                h.small
                  .attr("role", "status")
                  .children(
                    enabled ? t("settings.normalization.on") : t("settings.normalization.off"),
                  ),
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
                          ? t("settings.normalization.disable")
                          : t("settings.normalization.enable"),
                      )
                      .attr("aria-describedby", "normalization-title"),
                  )
                  .children(parts.thumb(h.span.class("ui-switch-thumb"))),
            }),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentNormalization.toLayer(player.normalizationChanges)));
