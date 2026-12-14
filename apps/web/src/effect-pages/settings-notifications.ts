import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import {
  type TrackNotificationsState,
  disableTrackNotifications,
  enableTrackNotifications,
  trackNotifications,
} from "../lib/track-notifications.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  switchBtn: css.class({
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    width: "40px",
    height: "22px",
    padding: "2px",
    borderRadius: "full",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface3",
    cursor: "pointer",
    flexShrink: 0,
    _disabled: { opacity: 0.5, cursor: "not-allowed" },
  }),
  switchOn: css.class({
    backgroundColor: "accent",
    borderColor: "accent",
    justifyContent: "flex-end",
  }),
  thumb: css.class({
    display: "block",
    width: "16px",
    height: "16px",
    borderRadius: "full",
    backgroundColor: "fg",
  }),
};

const statusText = (current: TrackNotificationsState): string => {
  if (current.permission === "unsupported") return t("settings.notifications.unsupported");
  if (current.permission === "denied") return t("settings.notifications.denied");
  return current.enabled ? t("settings.notifications.on") : t("settings.notifications.off");
};

const toggleNotificationsMachine = valueMachine({
  name: "settings-notifications-toggle",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Boolean,
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input: enable }) =>
      enable ? Effect.promise(enableTrackNotifications) : Effect.sync(disableTrackNotifications),
  },
});

export const SettingsNotifications = component(() =>
  Effect.gen(function* () {
    const current = yield* fromStream(trackNotifications.changes(), trackNotifications.state());
    const toggle = yield* useMachine(toggleNotificationsMachine);

    const unavailable = computed(
      () => current().permission === "unsupported" || current().permission === "denied",
    );

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "track-notifications-title",
      },
      h.h3({ id: "track-notifications-title" }, t("settings.notifications.title")),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.span(t("settings.notifications.hint")),
          h.small({ class: ui.muted, role: "status" }, () => statusText(current())),
        ),
        h.button(
          {
            type: "button",
            role: "switch",
            class: [
              "ui-switch",
              styles.switchBtn,
              () => (current().enabled ? styles.switchOn : undefined),
            ],
            disabled: () => unavailable() || toggle.running(),
            "aria-checked": () => (current().enabled ? "true" : "false"),
            "aria-label": () =>
              current().enabled
                ? t("settings.notifications.disable")
                : t("settings.notifications.enable"),
            "aria-describedby": "track-notifications-title",
            onClick: () => toggle.run(!current().enabled),
          },
          h.span({ class: `ui-switch-thumb ${styles.thumb}` }),
        ),
      ),
    );
  }),
);
