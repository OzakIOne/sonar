import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { For, Show, component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { buildSvgEqGeometry } from "../lib/equalizer-curve.ts";
import {
  MAX_EQUALIZER_PROFILE_NAME,
  deleteEqualizerProfile,
  equalizerProfiles,
  saveEqualizerProfile,
  syncEqualizerProfiles,
} from "../lib/equalizer-profiles.ts";
import {
  BUILTIN_EQUALIZER_PRESETS,
  EQUALIZER_FREQUENCIES,
  EQUALIZER_MAX_DB,
  EQUALIZER_MIN_DB,
  type EqualizerPresetName,
  detectEqualizerPreset,
  formatFrequency,
  formatGainDb,
  type BuiltinEqualizerPreset,
} from "../lib/equalizer.ts";
import {
  applyEqualizerPreset,
  player,
  resetEqualizer,
  setEqualizerBand,
  setEqualizerBands,
  setEqualizerEnabled,
} from "../lib/player.ts";
import { ToggleSwitch, ui } from "./page-kit.ts";

const t = createTranslator("fr");

const EQ_PLOT_HEIGHT = 180;
const EQ_PLOT_PADDING_Y = 12;
const EQ_SVG_WIDTH = 1000;

const styles = {
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  profiles: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  profileForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  profileInput: css.class({
    flex: "1",
    minWidth: "180px",
  }),
  profileList: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
  profileRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    paddingInline: "2",
    paddingBlock: "1.5",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    backgroundColor: "surface2",
  }),
};

const ProfileFormError = Schema.Literals(["empty", "limit"]);

const profileFormMachine = valueMachine({
  name: "settings-equalizer-profile-form",
  schema: Schema.Struct({
    name: Schema.String,
    error: Schema.NullOr(ProfileFormError),
  }),
  initial: { name: "", error: null },
  events: {
    UpdateName: { name: Schema.String },
    Clear: {},
    Rejected: { error: ProfileFormError },
  },
  on: {
    UpdateName: (state, { name }) => ({ ...state, name, error: null }),
    Clear: () => ({ name: "", error: null }),
    Rejected: (state, { error }) => ({ ...state, error }),
  },
});

const profileErrorText = (error: typeof ProfileFormError.Type | null): string => {
  if (error === "empty") return t("settings.equalizer.profile.error.empty");
  if (error === "limit") return t("settings.equalizer.profile.error.limit");
  return "";
};

const presetLabel = (preset: typeof EqualizerPresetName.Type): string => {
  switch (preset) {
    case "flat":
      return t("settings.equalizer.preset.flat");
    case "bass":
      return t("settings.equalizer.preset.bass");
    case "vocal":
      return t("settings.equalizer.preset.vocal");
    case "treble":
      return t("settings.equalizer.preset.treble");
    case "night":
      return t("settings.equalizer.preset.night");
    case "custom":
      return t("settings.equalizer.preset.custom");
  }
};

const isBuiltinPreset = (value: string): value is BuiltinEqualizerPreset =>
  BUILTIN_EQUALIZER_PRESETS.some((preset) => preset === value);

export const SettingsEqualizer = component(() =>
  Effect.gen(function* () {
    const state = yield* fromStream(player.equalizerChanges(), player.equalizer());
    const profiles = yield* fromStream(equalizerProfiles.changes, equalizerProfiles.get());
    const profileForm = yield* useMachine(profileFormMachine);
    const profileName = profileForm.select((current) => current.name);
    const profileError = profileForm.select((current) => current.error);

    yield* Effect.forkScoped(Stream.runDrain(syncEqualizerProfiles));

    const preset = computed(() => detectEqualizerPreset(state().bands));
    const svgGeometry = computed(() =>
      buildSvgEqGeometry(state().bands, {
        width: EQ_SVG_WIDTH,
        height: EQ_PLOT_HEIGHT,
        paddingY: EQ_PLOT_PADDING_Y,
      }),
    );

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": "equalizer-title",
      },
      h.h3({ id: "equalizer-title" }, t("settings.equalizer.title")),
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.span(t("settings.equalizer.hint")),
          h.small({ class: ui.muted, role: "status" }, () =>
            state().enabled ? t("settings.equalizer.on") : t("settings.equalizer.off"),
          ),
        ),
        ToggleSwitch({
          checked: () => state().enabled,
          label: () =>
            state().enabled ? t("settings.equalizer.disable") : t("settings.equalizer.enable"),
          describedBy: "equalizer-title",
          onChange: (next) => setEqualizerEnabled(next),
        }),
      ),
      h.div(
        { class: "settings-eq-toolbar" },
        h.div(
          { class: `inline-form ${styles.inlineForm}` },
          h.label({ for: "equalizer-preset" }, t("settings.equalizer.preset")),
          h.select(
            {
              class: `input ${ui.select}`,
              id: "equalizer-preset",
              value: preset,
              onChange: (event) => {
                const value = event.currentTarget.value;
                if (isBuiltinPreset(value)) applyEqualizerPreset(value);
              },
            },
            ...BUILTIN_EQUALIZER_PRESETS.map((name) =>
              h.option({ value: name }, presetLabel(name)),
            ),
            Show({
              when: () => preset() === "custom",
              children: () => h.option({ value: "custom" }, presetLabel("custom")),
            }),
          ),
          h.button(
            {
              class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
              type: "button",
              onClick: () => resetEqualizer(),
            },
            t("settings.equalizer.reset"),
          ),
        ),
      ),
      h.div(
        { class: `settings-eq-profiles ${styles.profiles}` },
        h.span({ class: `muted ${ui.muted}` }, t("settings.equalizer.profiles")),
        h.form(
          {
            class: `inline-form ${styles.profileForm}`,
            onSubmit: (event) => {
              event.preventDefault();
              const result = saveEqualizerProfile({
                name: profileName(),
                bands: state().bands,
              });
              if (result.kind === "saved") {
                profileForm.send.Clear();
                return;
              }
              profileForm.send.Rejected({
                error: result.kind === "invalid-name" ? "empty" : "limit",
              });
            },
          },
          h.label(
            { class: "visually-hidden", for: "equalizer-profile-name" },
            t("settings.equalizer.profile.name"),
          ),
          h.input({
            id: "equalizer-profile-name",
            class: `input ${ui.input} ${styles.profileInput}`,
            type: "text",
            autocomplete: "off",
            maxlength: MAX_EQUALIZER_PROFILE_NAME,
            placeholder: t("settings.equalizer.profile.placeholder"),
            value: profileName,
            onInput: (event) => profileForm.send.UpdateName({ name: event.currentTarget.value }),
          }),
          h.button(
            {
              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
              type: "submit",
            },
            t("settings.equalizer.profile.save"),
          ),
        ),
        Show({
          when: () => profileError() !== null,
          children: () =>
            h.p({ class: `field-error ${ui.error}`, role: "alert" }, () =>
              profileErrorText(profileError()),
            ),
        }),
        Show({
          when: () => profiles().length === 0,
          children: () => h.small({ class: ui.muted }, t("settings.equalizer.profile.empty")),
          fallback: () =>
            h.div(
              { class: `settings-eq-profile-list ${styles.profileList}`, role: "list" },
              For({
                each: profiles,
                key: (profile) => profile.id,
                children: (profile) =>
                  h.div(
                    { class: `settings-eq-profile-row ${styles.profileRow}`, role: "listitem" },
                    h.button(
                      {
                        type: "button",
                        class: `link ${ui.link}`,
                        "aria-label": t("settings.equalizer.profile.applyAction", {
                          name: profile.name,
                        }),
                        onClick: () => setEqualizerBands(profile.bands),
                      },
                      profile.name,
                    ),
                    h.button(
                      {
                        type: "button",
                        class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                        "aria-label": t("settings.equalizer.profile.deleteAction", {
                          name: profile.name,
                        }),
                        onClick: () => deleteEqualizerProfile(profile.id),
                      },
                      t("settings.equalizer.profile.delete"),
                    ),
                  ),
              }),
            ),
        }),
      ),
      h.div(
        {
          class: "settings-eq-rack",
          "data-disabled": () => (state().enabled ? undefined : "true"),
          "data-renderer": "svg",
        },
        h.div(
          { class: "settings-eq-gutter", "aria-hidden": "true" },
          h.span("+12 dB"),
          h.span("0 dB"),
          h.span("-12 dB"),
        ),
        h.div(
          { class: "settings-eq-board" },
          h.div(
            { class: "settings-eq-values" },
            ...EQUALIZER_FREQUENCIES.map((_, index) =>
              h.span({ class: "settings-eq-value" }, () => formatGainDb(state().bands[index] ?? 0)),
            ),
          ),
          h.div(
            { class: "settings-eq-stage" },
            () => {
              const geom = svgGeometry();
              return h.el(
                "svg",
                {
                  class: "settings-eq-canvas settings-eq-svg",
                  "aria-hidden": "true",
                  viewBox: `0 0 ${geom.width} ${geom.height}`,
                  preserveAspectRatio: "none",
                },
                ...geom.gridYs.map((y) =>
                  h.el("line", {
                    class: y === geom.zeroY ? "settings-eq-zero" : "settings-eq-grid",
                    x1: "0",
                    x2: String(geom.width),
                    y1: String(y),
                    y2: String(y),
                  }),
                ),
                ...geom.nodes.map((node) =>
                  h.el("rect", {
                    class: "settings-eq-bar",
                    x: String(node.bar.x),
                    y: String(node.bar.y),
                    width: String(node.bar.width),
                    height: String(node.bar.height),
                    rx: "4",
                  }),
                ),
                h.el("path", { class: "settings-eq-area", d: geom.areaPath }),
                h.el("path", { class: "settings-eq-line", d: geom.linePath }),
                ...geom.nodes.map((node) =>
                  h.el("circle", {
                    class: "settings-eq-dot",
                    cx: String(node.cx),
                    cy: String(node.cy),
                    r: "5",
                  }),
                ),
              );
            },
            h.div(
              { class: "settings-eq-faders" },
              ...EQUALIZER_FREQUENCIES.map((frequency, index) => {
                const freqLabel = formatFrequency(frequency);
                const id = `equalizer-band-${frequency}`;
                return h.div(
                  { class: "settings-eq-fader" },
                  h.input({
                    class: "settings-eq-slider",
                    id,
                    type: "range",
                    min: String(EQUALIZER_MIN_DB),
                    max: String(EQUALIZER_MAX_DB),
                    step: "0.5",
                    "aria-label": t("settings.equalizer.bandLabel", { freq: freqLabel }),
                    "aria-valuetext": () =>
                      t("settings.equalizer.bandValue", {
                        freq: freqLabel,
                        gain: formatGainDb(state().bands[index] ?? 0),
                      }),
                    value: () => String(state().bands[index] ?? 0),
                    onInput: (event) => {
                      const gain = Number(event.currentTarget.value);
                      if (!Number.isFinite(gain)) return;
                      setEqualizerBand(index, gain);
                    },
                    onDblClick: () => setEqualizerBand(index, 0),
                  }),
                );
              }),
            ),
          ),
          h.div(
            { class: "settings-eq-labels" },
            ...EQUALIZER_FREQUENCIES.map((frequency) =>
              h.label(
                { class: "settings-eq-freq", for: `equalizer-band-${frequency}` },
                formatFrequency(frequency),
              ),
            ),
          ),
        ),
      ),
    );
  }),
);
