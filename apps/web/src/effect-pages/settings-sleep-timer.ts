import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import {
  armTimedSleepTimer,
  armTrackEndSleepTimer,
  cancelSleepTimer,
  player,
} from "../lib/player.ts";
import { SleepMinutes, type SleepTimer, sleepTimerOff } from "../lib/sleep-timer.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");
const minutesId = "sleep-timer-minutes";
const errorId = "sleep-timer-minutes-error";
const deadlineFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });

const styles = {
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
};

const MinutesInput = Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(
  Schema.decodeTo(Schema.NumberFromString.pipe(Schema.decodeTo(SleepMinutes))),
);
const parseMinutes = Schema.decodeUnknownOption(MinutesInput);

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

const focusSleepMinutes = (): void => {
  globalThis.document?.getElementById(minutesId)?.focus();
};

const sleepFormMachine = valueMachine({
  name: "settings-sleep-timer",
  schema: Schema.Struct({
    minutes: Schema.String,
    touched: Schema.Boolean,
  }),
  initial: { minutes: "", touched: false },
  events: {
    Update: { minutes: Schema.String },
    Blur: {},
    MarkTouched: {},
    Reset: {},
  },
  on: {
    Update: (state, { minutes }) => ({ ...state, minutes }),
    Blur: (state) => ({ ...state, touched: true }),
    MarkTouched: (state) => ({ ...state, touched: true }),
    Reset: () => ({ minutes: "", touched: false }),
  },
});

export const SettingsSleepTimer = component(() =>
  Effect.gen(function* () {
    const timer = yield* fromStream(player.sleepTimerChanges(), sleepTimerOff);
    const form = yield* useMachine(sleepFormMachine);

    const parsed = computed(() => parseMinutes(form.value().minutes));
    const invalid = computed(() => form.value().touched && Option.isNone(parsed()));

    return h.form(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        novalidate: true,
        "aria-labelledby": "sleep-timer-title",
        onSubmit: (event) => {
          event.preventDefault();
          const minutes = parseMinutes(form.value().minutes);
          if (Option.isNone(minutes)) {
            form.send.MarkTouched();
            focusSleepMinutes();
            return;
          }
          form.send.Reset();
          armTimedSleepTimer(minutes.value);
        },
      },
      h.h3({ id: "sleep-timer-title" }, t("settings.sleepTimer.title")),
      h.p({ class: `muted ${ui.muted}`, role: "status" }, () => statusText(timer())),
      h.label({ for: minutesId, class: ui.label }, t("settings.sleepTimer.minutes")),
      h.div(
        { class: `inline-form ${styles.inlineForm}` },
        h.el("input", {
          class: `input ${ui.input}`,
          id: minutesId,
          inputmode: "numeric",
          autocomplete: "off",
          required: true,
          "aria-invalid": () => (invalid() ? "true" : "false"),
          "aria-describedby": () => (invalid() ? errorId : undefined),
          value: () => form.value().minutes,
          onInput: (event: Event & { readonly currentTarget: HTMLInputElement }) =>
            form.send.Update({ minutes: event.currentTarget.value }),
          onBlur: () => form.send.Blur(),
        }),
        h.button(
          { class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`, type: "submit" },
          t("settings.sleepTimer.start"),
        ),
      ),
      h.p({ class: `field-error ${ui.error}`, id: errorId, "aria-live": "polite" }, () =>
        invalid() ? t("settings.sleepTimer.invalid") : "",
      ),
      h.div(
        { class: `actions ${styles.actions}` },
        h.button(
          {
            class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
            type: "button",
            "aria-pressed": () => (timer().mode === "track-end" ? "true" : "false"),
            onClick: () => armTrackEndSleepTimer(),
          },
          t("settings.sleepTimer.trackEnd"),
        ),
        h.button(
          {
            class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
            type: "button",
            disabled: () => timer().mode === "off",
            onClick: () => {
              cancelSleepTimer();
              focusSleepMinutes();
            },
          },
          t("settings.sleepTimer.cancel"),
        ),
      ),
    );
  }),
);
