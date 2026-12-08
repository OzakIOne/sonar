import { Command, Component, Query, UiSchema, Validation } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  armTimedSleepTimer,
  armTrackEndSleepTimer,
  cancelSleepTimer,
  player,
} from "../lib/player.ts";
import { SleepMinutes, SleepTimer, sleepTimerOff } from "../lib/sleep-timer.ts";

const t = createTranslator("fr");
const minutesId = "sleep-timer-minutes";
const errorId = "sleep-timer-minutes-error";
const deadlineFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });
const MinutesInput = Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(
  Schema.decodeTo(Schema.NumberFromString.pipe(Schema.decodeTo(SleepMinutes))),
);
const parseMinutes = Schema.decodeUnknownOption(MinutesInput);
const MinutesForm = Validation.make(
  {
    minutes: {
      required: t("settings.sleepTimer.invalid"),
      rules: [Validation.Rule.fromSchema(MinutesInput, t("settings.sleepTimer.invalid"))],
    },
  },
  { mode: "onBlur" },
);

class CurrentSleepTimer extends Query.StreamService<CurrentSleepTimer>()(
  "sonar/web/CurrentSleepTimer",
  {
    success: SleepTimer,
    idleTimeToLive: 0,
  },
) {}

const focusSleepMinutes = Effect.sync(() => {
  if (typeof document !== "undefined") document.getElementById(minutesId)?.focus();
});
const FocusSleepMinutes = Command.make("FocusSleepMinutes", {}, () =>
  focusSleepMinutes.pipe(Effect.as(Component.noop)),
);
const ArmTimedSleep = Command.make(
  "ArmTimedSleep",
  { args: { minutes: SleepMinutes } },
  ({ minutes }) => Effect.sync(() => armTimedSleepTimer(minutes)).pipe(Effect.as(Component.noop)),
);
const ArmTrackEndSleep = Command.make("ArmTrackEndSleep", {}, () =>
  Effect.sync(armTrackEndSleepTimer).pipe(Effect.as(Component.noop)),
);
const CancelSleep = Command.make("CancelSleep", {}, () =>
  Effect.sync(cancelSleepTimer).pipe(Effect.andThen(focusSleepMinutes), Effect.as(Component.noop)),
);

const Message = UiSchema.TaggedEnum({
  UpdatedMinutes: { minutes: Schema.String },
  BlurredMinutes: {},
  SubmittedMinutes: {},
  ClickedArmTrackEnd: {},
  ClickedCancelTimer: {},
});

const statusText = (timer: SleepTimer): string => {
  switch (timer.mode) {
    case "off":
      return t("settings.sleepTimer.off");
    case "track-end":
      return t("settings.sleepTimer.trackEndStatus");
    case "deadline":
      return t("settings.sleepTimer.deadline", { date: deadlineFormat.format(timer.deadline) });
  }
};

export const SettingsSleepTimer = Html.component({
  name: "SettingsSleepTimer",
  model: Schema.Struct({ form: MinutesForm.State }),
  message: Message,
  restore: (model) => ({ ...model, form: MinutesForm.init({ minutes: "" }) }),
  queries: { timer: { query: CurrentSleepTimer, args: () => ({}) } },
})
  .make({
    init: () => ({ form: MinutesForm.init({ minutes: "" }) }),
    update: {
      UpdatedMinutes: ($, { minutes }) =>
        $.evolve({ form: MinutesForm.change($.model.form, "minutes", minutes) }),
      BlurredMinutes: ($) => $.evolve({ form: MinutesForm.blur($.model.form, "minutes") }),
      SubmittedMinutes: ($) => {
        const form = MinutesForm.submit($.model.form);
        const minutes = Option.flatMap(MinutesForm.validate(form).value, (value) =>
          parseMinutes(value.minutes),
        );
        if (Option.isNone(minutes)) return $.evolve({ form }).run(FocusSleepMinutes.make());
        return $.evolve({ form: MinutesForm.init({ minutes: "" }) }).run(
          ArmTimedSleep.make({ minutes: minutes.value }),
        );
      },
      ClickedArmTrackEnd: ($) => $.run(ArmTrackEndSleep.make()),
      ClickedCancelTimer: ($) => $.run(CancelSleep.make()),
    },
    view: (h, model) => {
      const timer = AsyncResult.isSuccess(h.queries.timer) ? h.queries.timer.value : sleepTimerOff;
      const field = MinutesForm.validate(model.form).fields.minutes;
      const invalid = field._tag === "Invalid";
      return h.form
        .class("panel settings-subpanel")
        .attrs({ novalidate: "", "aria-labelledby": "sleep-timer-title" })
        .on("submit", Message.SubmittedMinutes())
        .children(
          h.h3.attr("id", "sleep-timer-title").children(t("settings.sleepTimer.title")),
          h.p.class("muted").attr("role", "status").children(statusText(timer)),
          h.label.attr("for", minutesId).children(t("settings.sleepTimer.minutes")),
          h.div.class("inline-form").children(
            h.input
              .class("input")
              .attrs({
                id: minutesId,
                inputmode: "numeric",
                autocomplete: "off",
                required: "",
                "aria-invalid": invalid ? "true" : "false",
                "aria-describedby": invalid ? errorId : undefined,
              })
              .value(field.value)
              .on("input", ({ value }) => Message.UpdatedMinutes({ minutes: value }))
              .on("blur", Message.BlurredMinutes()),
            h.button
              .class("btn btn-primary")
              .attr("type", "submit")
              .children(t("settings.sleepTimer.start")),
          ),
          h.p
            .class("field-error")
            .attrs({ id: errorId, "aria-live": "polite" })
            .children(invalid ? field.errors.join(" ") : ""),
          h.div.class("actions").children(
            h.button
              .class("btn btn-secondary btn-sm")
              .attrs({
                type: "button",
                "aria-pressed": timer.mode === "track-end" ? "true" : "false",
              })
              .on("click", Message.ClickedArmTrackEnd())
              .children(t("settings.sleepTimer.trackEnd")),
            h.button
              .class("btn btn-ghost btn-sm")
              .attr("type", "button")
              .disabled(timer.mode === "off")
              .on("click", Message.ClickedCancelTimer())
              .children(t("settings.sleepTimer.cancel")),
          ),
        );
    },
  })
  .pipe(Component.provide(CurrentSleepTimer.toLayer(player.sleepTimerChanges)));
