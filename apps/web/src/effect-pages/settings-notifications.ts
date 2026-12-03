import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  TrackNotificationsState,
  disableTrackNotifications,
  enableTrackNotifications,
  syncTrackNotifications,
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
        : syncTrackNotifications();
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
            h.button
              .class("btn btn-secondary btn-sm")
              .attrs({
                type: "button",
                "aria-pressed": String(current.enabled),
              })
              .disabled(unavailable || busy)
              .on("click", Message.ClickedToggle({ enabled: current.enabled }))
              .children(
                current.enabled
                  ? t("settings.notifications.disable")
                  : t("settings.notifications.enable"),
              ),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentTrackNotifications.toLayer(trackNotifications.changes)));
