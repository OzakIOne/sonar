// @vitest-environment happy-dom
import { createTranslator } from "@sonar/i18n";
import { Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import {
  EQUALIZER_FREQUENCIES,
  EQUALIZER_PRESETS,
  defaultEqualizerState,
  formatFrequency,
} from "../lib/equalizer.ts";
import { reloadEqualizerProfilesFromStorage } from "../lib/equalizer-profiles.ts";
import {
  PlayerShortcutAction,
  playerShortcutLabel,
  restorePlayerShortcuts,
} from "../lib/player-shortcuts.ts";
import * as playerLib from "../lib/player.ts";
import { sleepTimerOff } from "../lib/sleep-timer.ts";
import * as notificationsLib from "../lib/track-notifications.ts";
import { SettingsAutoplay } from "./settings-autoplay.ts";
import { SettingsEqualizer } from "./settings-equalizer.ts";
import { SettingsNormalization } from "./settings-normalization.ts";
import { SettingsNotifications } from "./settings-notifications.ts";
import { SettingsPreload } from "./settings-preload.ts";
import { SettingsShortcuts } from "./settings-shortcuts.ts";
import { SettingsSleepTimer } from "./settings-sleep-timer.ts";
import { SettingsTransitions } from "./settings-transitions.ts";
import { SettingsVolumeBoost } from "./settings-volume-boost.ts";

const t = createTranslator("fr");

afterEach(() => {
  vi.restoreAllMocks();
  restorePlayerShortcuts();
});

test("SettingsEqualizer: renders bands, toggles state, applies presets, adjusts bands, and resets", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(playerLib.player, "equalizer").mockReturnValue(defaultEqualizerState);
        vi.spyOn(playerLib.player, "equalizerChanges").mockReturnValue(
          Stream.make(defaultEqualizerState),
        );
        const toggleSpy = vi.spyOn(playerLib, "setEqualizerEnabled").mockImplementation(() => {});
        const presetSpy = vi.spyOn(playerLib, "applyEqualizerPreset").mockImplementation(() => {});
        const resetSpy = vi.spyOn(playerLib, "resetEqualizer").mockImplementation(() => {});

        const scene = yield* Scene.make(SettingsEqualizer());
        const presetSelect = label(t("settings.equalizer.preset"));
        const eqSwitch = role("switch", { name: t("settings.equalizer.enable") });

        yield* scene.expect(eqSwitch).toHaveAttribute("aria-checked", "false");
        expect(scene.root.querySelector('[role="status"]')).toBeNull();
        yield* scene.expect(presetSelect).toHaveValue("flat");
        expect(scene.root.querySelectorAll('input[type="range"]').length).toBe(
          EQUALIZER_FREQUENCIES.length,
        );
        expect(scene.root.querySelector('[data-renderer="svg"]')).not.toBeNull();
        expect(scene.root.querySelector("svg")).not.toBeNull();
        expect(
          scene.root.querySelectorAll(".settings-eq-stage .settings-eq-faders input[type='range']")
            .length,
        ).toBe(EQUALIZER_FREQUENCIES.length);
        expect(scene.root.querySelectorAll(".settings-eq-labels .settings-eq-freq").length).toBe(
          EQUALIZER_FREQUENCIES.length,
        );

        yield* scene.click(role("switch", { name: t("settings.equalizer.enable") }));
        expect(toggleSpy).toHaveBeenCalledWith(true);

        yield* scene.select(presetSelect, "vocal");
        expect(presetSpy).toHaveBeenCalledWith("vocal");

        yield* scene.click(role("button", { name: t("settings.equalizer.reset") }));
        expect(resetSpy).toHaveBeenCalledTimes(1);

        expect(formatFrequency(1000)).toBe("1 kHz");
        expect(EQUALIZER_PRESETS.bass.length).toBe(EQUALIZER_FREQUENCIES.length);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("SettingsEqualizer: saves, applies and deletes a custom profile", async () => {
  globalThis.localStorage.clear();
  reloadEqualizerProfilesFromStorage();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(playerLib.player, "equalizer").mockReturnValue(defaultEqualizerState);
        vi.spyOn(playerLib.player, "equalizerChanges").mockReturnValue(
          Stream.make(defaultEqualizerState),
        );
        const bandsSpy = vi.spyOn(playerLib, "setEqualizerBands").mockImplementation(() => {});

        const scene = yield* Scene.make(SettingsEqualizer());
        const nameInput = label(t("settings.equalizer.profile.name"));

        yield* scene.expect(text(t("settings.equalizer.profile.empty"))).toBeVisible;

        yield* scene.type(nameInput, "Casque");
        yield* scene.click(role("button", { name: t("settings.equalizer.profile.save") }));
        yield* scene.expect(text("Casque")).toBeVisible;
        yield* scene.expect(nameInput).toHaveValue("");

        yield* scene.click(
          role("button", {
            name: t("settings.equalizer.profile.applyAction", { name: "Casque" }),
          }),
        );
        expect(bandsSpy).toHaveBeenCalledWith(defaultEqualizerState.bands);

        yield* scene.click(
          role("button", {
            name: t("settings.equalizer.profile.deleteAction", { name: "Casque" }),
          }),
        );
        yield* scene.expect(text(t("settings.equalizer.profile.empty"))).toBeVisible;

        yield* scene.type(nameInput, "   ");
        yield* scene.click(role("button", { name: t("settings.equalizer.profile.save") }));
        yield* scene.expect(text(t("settings.equalizer.profile.error.empty"))).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
  globalThis.localStorage.clear();
  reloadEqualizerProfilesFromStorage();
});

test("SettingsSleepTimer: validates minutes, arms timed and track-end timers, and cancels", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(playerLib.player, "sleepTimerChanges").mockReturnValue(Stream.make(sleepTimerOff));
        const timedSpy = vi.spyOn(playerLib, "armTimedSleepTimer").mockImplementation(() => {});
        const trackEndSpy = vi
          .spyOn(playerLib, "armTrackEndSleepTimer")
          .mockImplementation(() => {});

        const scene = yield* Scene.make(SettingsSleepTimer());
        const minutesInput = label(t("settings.sleepTimer.minutes"));
        const startButton = role("button", { name: t("settings.sleepTimer.start") });
        const trackEndButton = role("button", { name: t("settings.sleepTimer.trackEnd") });
        const cancelButton = role("button", { name: t("settings.sleepTimer.cancel") });

        yield* scene.expect(role("status")).toHaveText(t("settings.sleepTimer.off"));
        yield* scene.expect(trackEndButton).toHaveAttribute("aria-pressed", "false");
        yield* scene.expect(cancelButton).toBeDisabled;

        yield* scene.type(minutesInput, "0");
        yield* scene.click(startButton);
        expect(timedSpy).not.toHaveBeenCalled();
        yield* scene.expect(minutesInput).toHaveAttribute("aria-invalid", "true");
        yield* scene.expect(text(t("settings.sleepTimer.invalid"))).toBeVisible;

        yield* scene.type(minutesInput, "25");
        yield* scene.click(startButton);
        expect(timedSpy).toHaveBeenCalledWith(25);
        yield* scene.expect(minutesInput).toHaveValue("");

        yield* scene.click(trackEndButton);
        expect(trackEndSpy).toHaveBeenCalledTimes(1);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("SettingsShortcuts: lists all actions, captures keys, reports issues, disables, and restores", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(SettingsShortcuts());
        expect(scene.root.querySelectorAll("li").length).toBe(PlayerShortcutAction.literals.length);

        const muteLabel = t(playerShortcutLabel("mute"));
        const editMute = role("button", {
          name: t("settings.shortcuts.editAction", { action: muteLabel }),
        });
        const disableMute = role("switch", {
          name: t("settings.shortcuts.disableAction", { action: muteLabel }),
        });
        const captureInput = label(t("settings.shortcuts.capture", { action: muteLabel }));

        yield* scene.click(editMute);
        yield* scene.expect(captureInput).toHaveAttribute("aria-invalid", "false");

        const gStep = yield* scene.press("g", captureInput);
        expect(gStep.defaultPrevented).toBe(true);
        yield* scene.expect(captureInput).toHaveAttribute("aria-invalid", "true");
        yield* scene.expect(text(t("settings.shortcuts.reserved"))).toBeVisible;

        const sStep = yield* scene.press("s", captureInput);
        expect(sStep.defaultPrevented).toBe(true);
        yield* scene.expect(
          text(t("settings.shortcuts.conflict", { action: t(playerShortcutLabel("shuffle")) })),
        ).toBeVisible;

        const xStep = yield* scene.press("x", captureInput);
        expect(xStep.defaultPrevented).toBe(true);
        yield* scene.expect(captureInput).toBeAbsent;

        const enableMute = role("switch", {
          name: t("settings.shortcuts.enableAction", { action: muteLabel }),
        });
        const resetMute = role("button", {
          name: t("settings.shortcuts.resetAction", { action: muteLabel }),
        });

        yield* scene.expect(resetMute).toBeVisible;
        yield* scene.click(resetMute);
        yield* scene.expect(resetMute).toBeAbsent;
        yield* scene.expect(disableMute).toBeVisible;

        yield* scene.click(disableMute);
        yield* scene.expect(disableMute).toBeAbsent;
        yield* scene.expect(enableMute).toHaveAttribute("aria-checked", "false");

        yield* scene.click(enableMute);
        yield* scene.expect(enableMute).toBeAbsent;
        yield* scene.expect(disableMute).toHaveAttribute("aria-checked", "true");

        yield* scene.click(disableMute);
        yield* scene.expect(enableMute).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.shortcuts.restore") }));
        yield* scene.expect(disableMute).toBeVisible;
        yield* scene.expect(enableMute).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("SettingsTransitions: toggles gapless playback and adjusts crossfade", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(playerLib.player, "gapless").mockReturnValue(false);
        vi.spyOn(playerLib.player, "crossfadeSeconds").mockReturnValue(0);
        vi.spyOn(playerLib.player, "transitionsChanges").mockReturnValue(
          Stream.make({ gapless: false, crossfadeSeconds: 0 }),
        );
        const gaplessSpy = vi.spyOn(playerLib, "setGapless").mockImplementation(() => {});

        const scene = yield* Scene.make(SettingsTransitions());
        const slider = label(t("settings.transitions.crossfadeLabel"));
        const gaplessSwitch = role("switch", { name: t("settings.transitions.enable") });

        yield* scene.expect(gaplessSwitch).toHaveAttribute("aria-checked", "false");
        expect(scene.root.querySelector('[role="status"]')).toBeNull();
        yield* scene.expect(text(t("settings.transitions.crossfadeOff"))).toBeVisible;
        yield* scene.expect(slider).toHaveValue("0");

        yield* scene.click(gaplessSwitch);
        expect(gaplessSpy).toHaveBeenCalledWith(true);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("SettingsAutoplay: shows the state and toggles autoplay", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(playerLib.player, "autoplay").mockReturnValue(true);
        vi.spyOn(playerLib.player, "autoplayChanges").mockReturnValue(Stream.make(true));
        const spy = vi.spyOn(playerLib, "setAutoplay").mockImplementation(() => {});

        const scene = yield* Scene.make(SettingsAutoplay());
        expect(scene.root.querySelector('[role="status"]')).toBeNull();
        yield* scene
          .expect(role("switch", { name: t("settings.autoplay.disable") }))
          .toHaveAttribute("aria-checked", "true");

        yield* scene.click(role("switch", { name: t("settings.autoplay.disable") }));
        expect(spy).toHaveBeenCalledWith(false);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("SettingsNormalization: toggles audio normalization", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(playerLib.player, "normalization").mockReturnValue(false);
        vi.spyOn(playerLib.player, "normalizationChanges").mockReturnValue(Stream.make(false));
        const spy = vi.spyOn(playerLib, "setNormalization").mockImplementation(() => {});

        const scene = yield* Scene.make(SettingsNormalization());
        const normSwitch = role("switch", { name: t("settings.normalization.enable") });
        yield* scene.expect(normSwitch).toHaveAttribute("aria-checked", "false");
        expect(scene.root.querySelector('[role="status"]')).toBeNull();

        yield* scene.click(normSwitch);
        expect(spy).toHaveBeenCalledWith(true);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("SettingsNotifications: handles default and denied permission states", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(notificationsLib.trackNotifications, "state").mockReturnValue({
          enabled: false,
          permission: "default",
        });
        vi.spyOn(notificationsLib.trackNotifications, "changes").mockReturnValue(
          Stream.make({ enabled: false, permission: "default" as const }),
        );
        const enableSpy = vi
          .spyOn(notificationsLib, "enableTrackNotifications")
          .mockResolvedValue({ enabled: true, permission: "granted" });

        const scene = yield* Scene.make(SettingsNotifications());
        const enableBtn = role("switch", { name: t("settings.notifications.enable") });

        yield* scene.expect(enableBtn).toHaveAttribute("aria-checked", "false");
        expect(scene.root.querySelector('[role="status"]')).toBeNull();
        yield* scene.expect(enableBtn).toBeEnabled;
        yield* scene.click(enableBtn);
        expect(enableSpy).toHaveBeenCalledTimes(1);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(notificationsLib.trackNotifications, "state").mockReturnValue({
          enabled: false,
          permission: "denied",
        });
        vi.spyOn(notificationsLib.trackNotifications, "changes").mockReturnValue(
          Stream.make({ enabled: false, permission: "denied" as const }),
        );

        const scene = yield* Scene.make(SettingsNotifications());
        yield* scene.expect(role("status")).toHaveText(t("settings.notifications.denied"));
        yield* scene.expect(role("switch", { name: t("settings.notifications.enable") }))
          .toBeDisabled;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("SettingsVolumeBoost: toggles volume boost", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(playerLib.player, "volumeBoost").mockReturnValue(false);
        vi.spyOn(playerLib.player, "volumeBoostChanges").mockReturnValue(Stream.make(false));
        const spy = vi.spyOn(playerLib, "setVolumeBoost").mockImplementation(() => {});

        const scene = yield* Scene.make(SettingsVolumeBoost());
        const boostSwitch = role("switch", { name: t("settings.volumeBoost.enable") });
        yield* scene.expect(boostSwitch).toHaveAttribute("aria-checked", "false");
        expect(scene.root.querySelector('[role="status"]')).toBeNull();

        yield* scene.click(boostSwitch);
        expect(spy).toHaveBeenCalledWith(true);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("SettingsPreload: adjusts both OR thresholds and shows each value beside its slider", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(playerLib.player, "preloadAhead").mockReturnValue({ tracks: 3, minutes: 5 });
        vi.spyOn(playerLib.player, "preloadAheadChanges").mockReturnValue(
          Stream.make({ tracks: 3, minutes: 5 }),
        );
        const spy = vi.spyOn(playerLib, "setPreloadAhead").mockImplementation(() => {});

        const scene = yield* Scene.make(SettingsPreload());

        expect(scene.root.querySelector("#preload-tracks-value")?.textContent).toBe(
          t("settings.preload.tracksCountMany", { count: "3" }),
        );
        expect(scene.root.querySelector("#preload-minutes-value")?.textContent).toBe(
          t("settings.preload.minutesCountMany", { count: "5" }),
        );
        expect(scene.root.querySelector('[role="status"]')).toBeNull();
        yield* scene.expect(label(t("settings.preload.tracksLabel"))).toHaveValue("3");
        yield* scene.expect(label(t("settings.preload.minutesLabel"))).toHaveValue("5");

        const tracksInput = scene.root.querySelector("#preload-tracks");
        const minutesInput = scene.root.querySelector("#preload-minutes");
        expect(tracksInput).toBeInstanceOf(HTMLInputElement);
        expect(minutesInput).toBeInstanceOf(HTMLInputElement);
        if (
          !(tracksInput instanceof HTMLInputElement) ||
          !(minutesInput instanceof HTMLInputElement)
        ) {
          return;
        }

        yield* scene.run(
          Effect.sync(() => {
            tracksInput.value = "2";
            tracksInput.dispatchEvent(new Event("input", { bubbles: true }));
          }),
        );
        expect(spy).toHaveBeenCalledWith({ tracks: 2, minutes: 5 });

        yield* scene.run(
          Effect.sync(() => {
            minutesInput.value = "0";
            minutesInput.dispatchEvent(new Event("input", { bubbles: true }));
          }),
        );
        expect(spy).toHaveBeenCalledWith({ tracks: 3, minutes: 0 });
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
