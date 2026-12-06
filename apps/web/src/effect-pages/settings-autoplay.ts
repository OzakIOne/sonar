import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Switch } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { player, setAutoplay } from "../lib/player.ts";

const t = createTranslator("fr");

class CurrentAutoplay extends Query.StreamService<CurrentAutoplay>()("sonar/web/CurrentAutoplay", {
  success: Schema.Boolean,
  idleTimeToLive: 0,
}) {}

const ToggleAutoplay = Command.make(
  "ToggleAutoplay",
  { args: { enabled: Schema.Boolean } },
  ({ enabled }) => Effect.sync(() => setAutoplay(enabled)).pipe(Effect.as(Component.noop)),
);

const Message = UiSchema.TaggedEnum({
  ClickedToggle: { enabled: Schema.Boolean },
});

export const SettingsAutoplay = Html.component({
  name: "SettingsAutoplay",
  model: Schema.Struct({}),
  message: Message,
  restore: false,
  queries: { autoplay: { query: CurrentAutoplay, args: () => ({}) } },
})
  .make({
    init: () => ({}),
    update: {
      ClickedToggle: ($, { enabled }) => $.run(ToggleAutoplay.make({ enabled: !enabled })),
    },
    view: (h) => {
      const enabled = AsyncResult.isSuccess(h.queries.autoplay)
        ? h.queries.autoplay.value
        : player.autoplay();
      return h.section
        .class("panel settings-subpanel")
        .attr("aria-labelledby", "autoplay-title")
        .children(
          h.h3.attr("id", "autoplay-title").children(t("settings.autoplay.title")),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.span(t("settings.autoplay.hint")),
                h.small
                  .attr("role", "status")
                  .children(enabled ? t("settings.autoplay.on") : t("settings.autoplay.off")),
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
                        enabled ? t("settings.autoplay.disable") : t("settings.autoplay.enable"),
                      )
                      .attr("aria-describedby", "autoplay-title"),
                  )
                  .children(parts.thumb(h.span.class("ui-switch-thumb"))),
            }),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentAutoplay.toLayer(player.autoplayChanges)));
