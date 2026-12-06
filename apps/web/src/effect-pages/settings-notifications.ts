import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Switch } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  TrackNotificationsState,
  disableTrackNotifications,
  enableTrackNotifications,
  trackNotifications,
} from "../lib/track-notifications.ts";

const t = createTranslator("fr");

class CurrentTrackNotifications extends Query.StreamService<CurrentTrackNotifications>()(
  "sonar/web/CurrentTrackNotifications",
  {
    success: TrackNotificationsState,
    idleTimeToLive: 0,
  },
) {}

const EnableNotifications = Command.make("EnableTrackNotifications", {}, () =>
  Effect.promise(enableTrackNotifications).pipe(Effect.as(Component.noop)),
);

const DisableNotifications = Command.make("DisableTrackNotifications", {}, () =>
  Effect.sync(disableTrackNotifications).pipe(Effect.as(Component.noop)),
);

const Message = UiSchema.TaggedEnum({
  ClickedToggle: { enabled: Schema.Boolean },
});

const statusText = (current: TrackNotificationsState): string => {
  if (current.permission === "unsupported") return t("settings.notifications.unsupported");
  if (current.permission === "denied") return t("settings.notifications.denied");
  return current.enabled ? t("settings.notifications.on") : t("settings.notifications.off");
};

export const SettingsNotifications = Html.component({
  name: "SettingsNotifications",
  model: Schema.Struct({}),
  message: Message,
  restore: false,
  queries: { notifications: { query: CurrentTrackNotifications, args: () => ({}) } },
})
  .make({
    init: () => ({}),
    update: {
      ClickedToggle: ($, { enabled }) =>
        $.run(enabled ? DisableNotifications.make() : EnableNotifications.make()),
    },
    view: (h) => {
      const current = AsyncResult.isSuccess(h.queries.notifications)
        ? h.queries.notifications.value
        : trackNotifications.state();
      const unavailable = current.permission === "unsupported" || current.permission === "denied";
      const busy = h.isRunning(EnableNotifications) || h.isRunning(DisableNotifications);
      return h.section
        .class("panel settings-subpanel")
        .attr("aria-labelledby", "track-notifications-title")
        .children(
          h.h3.attr("id", "track-notifications-title").children(t("settings.notifications.title")),
          h.div.class("row").children(
            h.div
              .class("title")
              .children(
                h.span(t("settings.notifications.hint")),
                h.small.attr("role", "status").children(statusText(current)),
              ),
            Switch(h, {
              props: { checked: current.enabled, disabled: unavailable || busy },
              onToggle: () => Message.ClickedToggle({ enabled: current.enabled }),
              view: (parts) =>
                parts
                  .root(
                    h.button
                      .class("ui-switch")
                      .attr(
                        "aria-label",
                        current.enabled
                          ? t("settings.notifications.disable")
                          : t("settings.notifications.enable"),
                      )
                      .attr("aria-describedby", "track-notifications-title"),
                  )
                  .children(parts.thumb(h.span.class("ui-switch-thumb"))),
            }),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentTrackNotifications.toLayer(trackNotifications.changes)));
