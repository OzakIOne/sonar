import { Command, Component, Mount } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { expect, test } from "vitest";
import {
  EQUALIZER_FREQUENCIES,
  EQUALIZER_PRESETS,
  EqualizerPresetName,
  defaultEqualizerState,
  formatFrequency,
} from "../lib/equalizer.ts";
import {
  PlayerShortcutAction,
  ShortcutPress,
  playerShortcutLabel,
} from "../lib/player-shortcuts.ts";
import { PreloadAheadSchema } from "../lib/player-storage.ts";
import { SleepMinutes, sleepTimerOff } from "../lib/sleep-timer.ts";
import { MountEqChart, SettingsEqualizer } from "./settings-equalizer.ts";
import { SettingsAutoplay } from "./settings-autoplay.ts";
import { SettingsNormalization } from "./settings-normalization.ts";
import { SettingsNotifications } from "./settings-notifications.ts";
import { SettingsPreload } from "./settings-preload.ts";
import { SettingsShortcuts } from "./settings-shortcuts.ts";
import { SettingsSleepTimer } from "./settings-sleep-timer.ts";
import { SettingsTransitions } from "./settings-transitions.ts";
import { SettingsVolumeBoost } from "./settings-volume-boost.ts";

const t = createTranslator("fr");

type SettingsShortcutsMsg = Component.Message<typeof SettingsShortcuts>;

const ToggleEqualizer = Command.make("ToggleEqualizer", { args: { enabled: Schema.Boolean } }, () =>
  Effect.succeed(Component.noop),
);
const SetEqualizerBand = Command.make(
  "SetEqualizerBand",
  { args: { index: Schema.Number, gain: Schema.Number } },
  () => Effect.succeed(Component.noop),
);
const ApplyEqualizerPreset = Command.make(
  "ApplyEqualizerPreset",
  { args: { preset: EqualizerPresetName } },
  () => Effect.succeed(Component.noop),
);
const ResetEqualizer = Command.make("ResetEqualizer", {}, () => Effect.succeed(Component.noop));

const FocusSleepMinutes = Command.make("FocusSleepMinutes", {}, () =>
  Effect.succeed(Component.noop),
);
const ArmTimedSleep = Command.make("ArmTimedSleep", { args: { minutes: SleepMinutes } }, () =>
  Effect.succeed(Component.noop),
);
const ArmTrackEndSleep = Command.make("ArmTrackEndSleep", {}, () => Effect.succeed(Component.noop));
const CancelSleep = Command.make("CancelSleep", {}, () => Effect.succeed(Component.noop));

const FocusShortcutCaptureMount = Mount.make(
  "FocusShortcutCapture",
  {},
  (_input: HTMLInputElement) => Effect.succeed(Component.noop),
);
const FocusShortcutEdit = Command.make(
  "FocusShortcutEdit",
  { args: { action: PlayerShortcutAction } },
  () => Effect.succeed(Component.noop),
);
const SaveShortcut = Command.make(
  "SaveShortcut",
  { args: { action: PlayerShortcutAction, press: ShortcutPress } },
  (): Effect.Effect<SettingsShortcutsMsg> =>
    Effect.succeed({ _tag: "CompletedCapture", action: "mute" }),
);
const DisableShortcut = Command.make(
  "DisableShortcut",
  { args: { action: PlayerShortcutAction } },
  () => Effect.succeed(Component.noop),
);
const RestoreShortcuts = Command.make("RestoreShortcuts", {}, () => Effect.succeed(Component.noop));

const ToggleGapless = Command.make("ToggleGapless", { args: { enabled: Schema.Boolean } }, () =>
  Effect.succeed(Component.noop),
);
const SetCrossfade = Command.make("SetCrossfade", { args: { seconds: Schema.Number } }, () =>
  Effect.succeed(Component.noop),
);

const ToggleAutoplay = Command.make("ToggleAutoplay", { args: { enabled: Schema.Boolean } }, () =>
  Effect.succeed(Component.noop),
);

const ToggleNormalization = Command.make(
  "ToggleNormalization",
  { args: { enabled: Schema.Boolean } },
  () => Effect.succeed(Component.noop),
);

const EnableTrackNotifications = Command.make("EnableTrackNotifications", {}, () =>
  Effect.succeed(Component.noop),
);
const DisableTrackNotifications = Command.make("DisableTrackNotifications", {}, () =>
  Effect.succeed(Component.noop),
);

const ToggleVolumeBoost = Command.make(
  "ToggleVolumeBoost",
  { args: { enabled: Schema.Boolean } },
  () => Effect.succeed(Component.noop),
);

const SetPreloadAhead = Command.make(
  "SetPreloadAhead",
  { args: { setting: PreloadAheadSchema } },
  () => Effect.succeed(Component.noop),
);

const decodeSleepMinutes = Schema.decodeSync(SleepMinutes);

test("SettingsEqualizer: renders bands, toggles state, applies presets, adjusts bands, and resets", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsEqualizer, {});
        const presetSelect = HtmlLocator.label(t("settings.equalizer.preset"));
        const band1k = HtmlLocator.label(formatFrequency(1000));

        s.expectMount(MountEqChart({ bands: defaultEqualizerState.bands, enabled: false }))
          .loaded("equalizer", defaultEqualizerState)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.equalizer.off"))
          .expect(presetSelect)
          .toHaveValue("flat")
          .expect(Locator.attr("type", "range"))
          .toHaveCount(EQUALIZER_FREQUENCIES.length)
          .click(HtmlLocator.role("button", { name: t("settings.equalizer.enable") }))
          .expectExact(ToggleEqualizer.make({ enabled: true }))
          .resolve(ToggleEqualizer, Component.noop)
          .expectNone();

        s.loaded("equalizer", { enabled: true, bands: [...EQUALIZER_PRESETS.bass] })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.equalizer.on"))
          .expect(presetSelect)
          .toHaveValue("bass")
          .click(HtmlLocator.role("button", { name: t("settings.equalizer.disable") }))
          .expectExact(ToggleEqualizer.make({ enabled: false }))
          .resolve(ToggleEqualizer, Component.noop)
          .expectNone();

        s.change(presetSelect, "vocal")
          .expectExact(ApplyEqualizerPreset.make({ preset: "vocal" }))
          .resolve(ApplyEqualizerPreset, Component.noop)
          .expectNone();

        s.loaded("equalizer", { enabled: true, bands: [1.5, 0, 0, 0, 0, 0, 0, 0, 0, 0] })
          .expect(presetSelect)
          .toHaveValue("custom")
          .change(presetSelect, "custom")
          .expectNone();

        s.type(band1k, "4.5")
          .expectExact(SetEqualizerBand.make({ index: 5, gain: 4.5 }))
          .resolve(SetEqualizerBand, Component.noop)
          .expectNone();

        s.type(band1k, "not-a-number").expectNone();

        s.click(HtmlLocator.role("button", { name: t("settings.equalizer.reset") }))
          .expectExact(ResetEqualizer.make({}))
          .resolve(ResetEqualizer, Component.noop)
          .expectNone();

        s.expect(Locator.attr("data-renderer", "tanstack"))
          .toExist()
          .click(HtmlLocator.role("button", { name: t("settings.equalizer.view.svg") }))
          .expect(Locator.attr("data-renderer", "svg"))
          .toExist()
          .expect(Locator.tag("svg"))
          .toExist()
          .expect(Locator.attr("type", "range"))
          .toHaveCount(EQUALIZER_FREQUENCIES.length)
          .click(HtmlLocator.role("button", { name: t("settings.equalizer.view.tanstack") }))
          .expectMount(MountEqChart({ bands: [1.5, 0, 0, 0, 0, 0, 0, 0, 0, 0], enabled: true }))
          .expect(Locator.attr("data-renderer", "tanstack"))
          .toExist();
      }),
    ),
  );
});

test("SettingsSleepTimer: validates minutes, arms timed and track-end timers, and cancels", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsSleepTimer, {});
        const minutesInput = HtmlLocator.label(t("settings.sleepTimer.minutes"));
        const startButton = HtmlLocator.role("button", { name: t("settings.sleepTimer.start") });
        const trackEndButton = HtmlLocator.role("button", {
          name: t("settings.sleepTimer.trackEnd"),
        });
        const cancelButton = HtmlLocator.role("button", {
          name: t("settings.sleepTimer.cancel"),
        });

        s.loaded("timer", sleepTimerOff)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.sleepTimer.off"))
          .expect(trackEndButton)
          .toHaveAttribute("aria-pressed", "false")
          .expect(cancelButton)
          .toBeDisabled(true);

        s.blur(minutesInput)
          .expect(minutesInput)
          .toHaveAttribute("aria-invalid", "true")
          .expect(minutesInput)
          .toHaveAttribute("aria-describedby", "sleep-timer-minutes-error")
          .expect(Locator.text(t("settings.sleepTimer.invalid")))
          .toExist();

        s.type(minutesInput, "0")
          .click(startButton)
          .expectExact(FocusSleepMinutes.make({}))
          .resolve(FocusSleepMinutes, Component.noop)
          .expectNone();

        s.type(minutesInput, "25")
          .click(startButton)
          .expectExact(ArmTimedSleep.make({ minutes: decodeSleepMinutes(25) }))
          .resolve(ArmTimedSleep, Component.noop)
          .expect(minutesInput)
          .toHaveValue("");

        s.click(trackEndButton)
          .expectExact(ArmTrackEndSleep.make({}))
          .resolve(ArmTrackEndSleep, Component.noop)
          .expectNone();

        s.loaded("timer", { mode: "track-end" })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.sleepTimer.trackEndStatus"))
          .expect(trackEndButton)
          .toHaveAttribute("aria-pressed", "true")
          .expect(cancelButton)
          .toBeDisabled(false)
          .click(cancelButton)
          .expectExact(CancelSleep.make({}))
          .resolve(CancelSleep, Component.noop)
          .expectNone();

        const deadline = Date.UTC(2026, 11, 4, 22, 30);
        s.loaded("timer", { mode: "deadline", deadline })
          .expect(cancelButton)
          .toBeDisabled(false)
          .expect(HtmlLocator.role("status"))
          .toHaveText(/Arrêt prévu/);
      }),
    ),
  );
});

test("SettingsSleepTimer: story rejects non-integer input and resets form on valid submit", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsSleepTimer, {});
        s.loaded("timer", sleepTimerOff);

        s.send({ _tag: "UpdatedMinutes", minutes: "12.5" })
          .send({ _tag: "SubmittedMinutes" })
          .expectExact(FocusSleepMinutes.make({}))
          .resolve(FocusSleepMinutes, Component.noop)
          .expectNone();
        expect(s.model.form.values.minutes).toBe("12.5");

        s.send({ _tag: "UpdatedMinutes", minutes: "45" })
          .send({ _tag: "SubmittedMinutes" })
          .expectExact(ArmTimedSleep.make({ minutes: decodeSleepMinutes(45) }))
          .resolve(ArmTimedSleep, Component.noop)
          .expectNone();
        expect(s.model.form.values.minutes).toBe("");
      }),
    ),
  );
});

test("SettingsShortcuts: lists all actions, captures keys, reports issues, disables, and restores", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsShortcuts, {});
        s.expect(Locator.tag("li")).toHaveCount(PlayerShortcutAction.literals.length);

        const muteLabel = t(playerShortcutLabel("mute"));
        const editMute = HtmlLocator.role("button", {
          name: t("settings.shortcuts.editAction", { action: muteLabel }),
        });
        const disableMute = HtmlLocator.role("button", {
          name: t("settings.shortcuts.disableAction", { action: muteLabel }),
        });
        const captureInput = Locator.attr("id", "player-shortcut-capture");

        s.click(editMute)
          .mounted(FocusShortcutCaptureMount)
          .expect(captureInput)
          .toHaveAttribute("aria-invalid", "false");

        s.keydown(captureInput, "Tab").expectIgnored();
        s.keydown(captureInput, "Shift").expectIgnored();
        s.keydown(captureInput, "F5").expectIgnored();
        s.keydown(captureInput, "x", { repeat: true }).expectIgnored();
        s.keydown(captureInput, "x", { composing: true }).expectIgnored();

        s.keydown(captureInput, "g").expectDefaultPrevented().expectExact(SaveShortcut);
        expect(s.pending[0]?.command.args).toMatchObject({
          action: "mute",
          press: { key: "g", alt: false, ctrl: false, meta: false },
        });
        s.resolve(SaveShortcut, {
          _tag: "RejectedCapture",
          action: "mute",
          issue: { kind: "reserved" },
        })
          .expect(captureInput)
          .toHaveAttribute("aria-invalid", "true")
          .expect(Locator.text(t("settings.shortcuts.reserved")))
          .toExist();

        s.keydown(captureInput, "s")
          .expectDefaultPrevented()
          .expectExact(SaveShortcut)
          .resolve(SaveShortcut, {
            _tag: "RejectedCapture",
            action: "mute",
            issue: { kind: "conflict", action: "shuffle" },
          })
          .expect(
            Locator.text(
              t("settings.shortcuts.conflict", { action: t(playerShortcutLabel("shuffle")) }),
            ),
          )
          .toExist();

        s.keydown(captureInput, "x")
          .expectDefaultPrevented()
          .expectExact(SaveShortcut)
          .resolve(SaveShortcut, { _tag: "CompletedCapture", action: "mute" })
          .expect(captureInput)
          .toBeAbsent()
          .expectExact(FocusShortcutEdit.make({ action: "mute" }))
          .resolve(FocusShortcutEdit, Component.noop)
          .expectNone();

        s.click(editMute)
          .mounted(FocusShortcutCaptureMount)
          .keydown(captureInput, "Escape")
          .expectDefaultPrevented()
          .expect(captureInput)
          .toBeAbsent()
          .expectExact(FocusShortcutEdit.make({ action: "mute" }))
          .resolve(FocusShortcutEdit, Component.noop)
          .expectNone();

        s.click(editMute)
          .mounted(FocusShortcutCaptureMount)
          .blur(captureInput)
          .expect(captureInput)
          .toBeAbsent()
          .expectNone();

        s.click(disableMute)
          .expectExact(
            DisableShortcut.make({ action: "mute" }),
            FocusShortcutEdit.make({ action: "mute" }),
          )
          .resolve(DisableShortcut, Component.noop)
          .resolve(FocusShortcutEdit, Component.noop)
          .expectNone();

        s.subscription("player-shortcut-settings", {
          _tag: "ChangedShortcuts",
          overrides: { mute: null },
        })
          .expect(Locator.text(t("settings.shortcuts.off")))
          .toExist()
          .expect(disableMute)
          .toBeDisabled(true);

        s.click(HtmlLocator.role("button", { name: t("settings.shortcuts.restore") }))
          .expectExact(RestoreShortcuts.make({}))
          .resolve(RestoreShortcuts, Component.noop)
          .expectNone();
      }),
    ),
  );
});

test("SettingsShortcuts: story ignores stale capture blur/completion for another action", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(SettingsShortcuts, {});
        s.send({ _tag: "ClickedEdit", action: "mute" });
        expect(s.model.capture).toEqual({ action: "mute", issue: null });

        s.send({ _tag: "BlurredCapture", action: "shuffle" }).expectNone();
        expect(s.model.capture).toEqual({ action: "mute", issue: null });

        s.send({ _tag: "CompletedCapture", action: "shuffle" }).expectNone();
        expect(s.model.capture).toEqual({ action: "mute", issue: null });

        s.send({ _tag: "BlurredCapture", action: "mute" }).expectNone();
        expect(s.model.capture).toBeNull();
      }),
    ),
  );
});

test("SettingsTransitions: toggles gapless playback and adjusts crossfade seconds", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsTransitions, {});
        const slider = HtmlLocator.label(t("settings.transitions.crossfadeLabel"));

        s.loaded("transitions", { gapless: false, crossfadeSeconds: 0 })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.transitions.gaplessOff"))
          .expect(Locator.text(t("settings.transitions.crossfadeOff")))
          .toExist()
          .expect(slider)
          .toHaveValue("0")
          .click(HtmlLocator.role("button", { name: t("settings.transitions.enable") }))
          .expectExact(ToggleGapless.make({ enabled: true }))
          .resolve(ToggleGapless, Component.noop)
          .expectNone();

        s.loaded("transitions", { gapless: true, crossfadeSeconds: 5 })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.transitions.gaplessOn"))
          .expect(slider)
          .toHaveAttribute(
            "aria-valuetext",
            t("settings.transitions.crossfadeSeconds", { seconds: "5" }),
          )
          .click(HtmlLocator.role("button", { name: t("settings.transitions.disable") }))
          .expectExact(ToggleGapless.make({ enabled: false }))
          .resolve(ToggleGapless, Component.noop)
          .expectNone();

        s.type(slider, "8")
          .expectExact(SetCrossfade.make({ seconds: 8 }))
          .resolve(SetCrossfade, Component.noop)
          .expectNone();

        s.type(slider, "NaN").expectNone();
      }),
    ),
  );
});

test("SettingsAutoplay: shows the state and toggles autoplay", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsAutoplay, {});
        s.loaded("autoplay", true)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.autoplay.on"))
          .expect(HtmlLocator.role("button", { name: t("settings.autoplay.disable") }))
          .toHaveAttribute("aria-pressed", "true")
          .click(HtmlLocator.role("button", { name: t("settings.autoplay.disable") }))
          .expectExact(ToggleAutoplay.make({ enabled: false }))
          .resolve(ToggleAutoplay, Component.noop)
          .expectNone();

        s.loaded("autoplay", false)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.autoplay.off"))
          .click(HtmlLocator.role("button", { name: t("settings.autoplay.enable") }))
          .expectExact(ToggleAutoplay.make({ enabled: true }))
          .resolve(ToggleAutoplay, Component.noop)
          .expectNone();
      }),
    ),
  );
});

test("SettingsNormalization: toggles audio normalization on and off", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsNormalization, {});
        s.loaded("normalization", false)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.normalization.off"))
          .click(HtmlLocator.role("button", { name: t("settings.normalization.enable") }))
          .expectExact(ToggleNormalization.make({ enabled: true }))
          .resolve(ToggleNormalization, Component.noop)
          .expectNone();

        s.loaded("normalization", true)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.normalization.on"))
          .click(HtmlLocator.role("button", { name: t("settings.normalization.disable") }))
          .expectExact(ToggleNormalization.make({ enabled: false }))
          .resolve(ToggleNormalization, Component.noop)
          .expectNone();
      }),
    ),
  );
});

test("SettingsNotifications: handles default, granted, denied, and unsupported permission states", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsNotifications, {});
        const enableBtn = HtmlLocator.role("button", { name: t("settings.notifications.enable") });
        const disableBtn = HtmlLocator.role("button", {
          name: t("settings.notifications.disable"),
        });

        s.loaded("notifications", { enabled: false, permission: "default" })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.notifications.off"))
          .expect(enableBtn)
          .toBeDisabled(false)
          .click(enableBtn)
          .expect(enableBtn)
          .toBeDisabled(true)
          .expectExact(EnableTrackNotifications.make({}))
          .resolve(EnableTrackNotifications, Component.noop)
          .expect(enableBtn)
          .toBeDisabled(false);

        s.loaded("notifications", { enabled: true, permission: "granted" })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.notifications.on"))
          .expect(disableBtn)
          .toBeDisabled(false)
          .click(disableBtn)
          .expect(disableBtn)
          .toBeDisabled(true)
          .expectExact(DisableTrackNotifications.make({}))
          .resolve(DisableTrackNotifications, Component.noop)
          .expect(disableBtn)
          .toBeDisabled(false);

        s.loaded("notifications", { enabled: false, permission: "denied" })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.notifications.denied"))
          .expect(enableBtn)
          .toBeDisabled(true);

        s.loaded("notifications", { enabled: false, permission: "unsupported" })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.notifications.unsupported"))
          .expect(enableBtn)
          .toBeDisabled(true);
      }),
    ),
  );
});

test("SettingsVolumeBoost: toggles volume boost on and off", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsVolumeBoost, {});
        s.loaded("boost", false)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.volumeBoost.off"))
          .click(HtmlLocator.role("button", { name: t("settings.volumeBoost.enable") }))
          .expectExact(ToggleVolumeBoost.make({ enabled: true }))
          .resolve(ToggleVolumeBoost, Component.noop)
          .expectNone();

        s.loaded("boost", true)
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.volumeBoost.on"))
          .click(HtmlLocator.role("button", { name: t("settings.volumeBoost.disable") }))
          .expectExact(ToggleVolumeBoost.make({ enabled: false }))
          .resolve(ToggleVolumeBoost, Component.noop)
          .expectNone();
      }),
    ),
  );
});

test("SettingsPreload: changes unit and value and formats status", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SettingsPreload, {});
        const unitSelect = HtmlLocator.label(t("settings.preload.unitLabel"));
        const valueSlider = HtmlLocator.label(t("settings.preload.valueLabel"));

        s.loaded("preload", { unit: "tracks", value: 3 })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.preload.tracksMany", { count: "3" }))
          .change(unitSelect, "minutes")
          .expectExact(SetPreloadAhead.make({ setting: { unit: "minutes", value: 3 } }))
          .resolve(SetPreloadAhead, Component.noop)
          .expectNone();

        s.loaded("preload", { unit: "minutes", value: 15 })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.preload.minutesMany", { count: "15" }))
          .type(valueSlider, "0")
          .expectExact(SetPreloadAhead.make({ setting: { unit: "minutes", value: 0 } }))
          .resolve(SetPreloadAhead, Component.noop)
          .expectNone();

        s.loaded("preload", { unit: "tracks", value: 0 })
          .expect(HtmlLocator.role("status"))
          .toHaveText(t("settings.preload.off"));
      }),
    ),
  );
});
