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
import { t } from "../lib/locale.ts";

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
  toolbar: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    rowGap: "2",
    columnGap: "3",
  }),
  rack: css.class({
    display: "grid",
    gridTemplateColumns: "3.25rem minmax(0, 1fr)",
    gap: "2",
    alignItems: "stretch",
    overflowX: "auto",
    padding: "3",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderRadius: "md",
    backgroundColor: "surface0",
  }),
  gutter: css.class({
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    paddingBlock: "calc(1.25rem + 12px)",
    fontSize: "xs",
    fontVariantNumeric: "tabular-nums",
    color: "fgSubtle",
    textAlign: "end",
    userSelect: "none",
  }),
  board: css.class({
    display: "grid",
    gridTemplateRows: "auto 180px auto",
    gap: "1",
    minWidth: "440px",
  }),
  bandRow: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(10, minmax(0, 1fr))",
  }),
  value: css.class({
    textAlign: "center",
    fontSize: "xs",
    fontVariantNumeric: "tabular-nums",
    color: "fgMuted",
    whiteSpace: "nowrap",
  }),
  freq: css.class({
    textAlign: "center",
    fontSize: "xs",
    color: "fgSubtle",
    whiteSpace: "nowrap",
    cursor: "pointer",
  }),
  stage: css.class({
    position: "relative",
    height: "180px",
  }),
  canvas: css.class({
    position: "absolute",
    inset: "0",
    display: "block",
    width: "full",
    height: "full",
    pointerEvents: "none",
  }),
  grid: css.class({
    stroke: "border",
    strokeWidth: "1",
    strokeOpacity: "0.55",
    vectorEffect: "non-scaling-stroke",
  }),
  zero: css.class({
    stroke: "fgSubtle",
    strokeWidth: "1",
    strokeDasharray: "3 3",
    strokeOpacity: "0.7",
    vectorEffect: "non-scaling-stroke",
  }),
  bar: css.class({
    fill: "accent",
    fillOpacity: "0.28",
    ".settings-eq-rack[data-disabled=true] &": { fill: "fgSubtle" },
  }),
  area: css.class({
    fill: "accent",
    fillOpacity: "0.14",
    ".settings-eq-rack[data-disabled=true] &": { fill: "fgSubtle" },
  }),
  line: css.class({
    fill: "none",
    stroke: "accent",
    strokeWidth: "2.5",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    vectorEffect: "non-scaling-stroke",
    ".settings-eq-rack[data-disabled=true] &": { stroke: "fgSubtle" },
  }),
  dot: css.class({
    fill: "surface1",
    stroke: "accent",
    strokeWidth: "2",
    vectorEffect: "non-scaling-stroke",
    ".settings-eq-rack[data-disabled=true] &": { stroke: "fgSubtle" },
  }),
  faders: css.class({
    position: "relative",
    zIndex: "1",
    height: "full",
    paddingBlock: "3",
  }),
  fader: css.class({
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "full",
    overflow: "visible",
  }),
  slider: css.class({
    appearance: "none",
    WebkitAppearance: "none",
    width: "156px",
    height: "24px",
    margin: "0",
    background: "transparent",
    cursor: "ns-resize",
    transform: "rotate(-90deg)",
    transformOrigin: "center",
    flexShrink: "0",
    "&::-webkit-slider-runnable-track": {
      width: "full",
      height: "2px",
      background: "color-mix(in srgb, var(--border) 75%, transparent)",
      borderRadius: "full",
    },
    "&::-webkit-slider-thumb": {
      WebkitAppearance: "none",
      width: "14px",
      height: "14px",
      marginTop: "-6px",
      borderRadius: "full",
      borderWidth: "2px",
      borderStyle: "solid",
      borderColor: "accent",
      backgroundColor: "surface0",
      boxShadow: "0 1px 4px rgb(0 0 0 / 0.35)",
      transitionProperty: "transform, background-color",
      transitionDuration: "var(--dur-hover)",
      transitionTimingFunction: "var(--ease-out)",
    },
    "&:hover::-webkit-slider-thumb": {
      transform: { hoverFineMotion: "scale(1.2)" },
      backgroundColor: { hoverFine: "accent" },
    },
    "&:focus-visible::-webkit-slider-thumb": {
      transform: { motionSafe: "scale(1.2)" },
      backgroundColor: "accent",
    },
    "&::-moz-range-track": {
      width: "full",
      height: "2px",
      background: "color-mix(in srgb, var(--border) 75%, transparent)",
      borderRadius: "full",
    },
    "&::-moz-range-thumb": {
      width: "14px",
      height: "14px",
      borderRadius: "full",
      borderWidth: "2px",
      borderStyle: "solid",
      borderColor: "accent",
      backgroundColor: "surface0",
      boxShadow: "0 1px 4px rgb(0 0 0 / 0.35)",
    },
    "&[data-disabled=true]::-webkit-slider-thumb": { borderColor: "fgSubtle" },
    "&[data-disabled=true]::-moz-range-thumb": { borderColor: "fgSubtle" },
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
        { class: `settings-eq-toolbar ${styles.toolbar}` },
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
              class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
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
              class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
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
                        class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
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
          class: `settings-eq-rack ${styles.rack}`,
          "data-disabled": () => (state().enabled ? undefined : "true"),
          "data-renderer": "svg",
        },
        h.div(
          { class: `settings-eq-gutter ${styles.gutter}`, "aria-hidden": "true" },
          h.span("+12 dB"),
          h.span("0 dB"),
          h.span("-12 dB"),
        ),
        h.div(
          { class: `settings-eq-board ${styles.board}` },
          h.div(
            { class: `settings-eq-values ${styles.bandRow}` },
            ...EQUALIZER_FREQUENCIES.map((_, index) =>
              h.span({ class: `settings-eq-value ${styles.value}` }, () =>
                formatGainDb(state().bands[index] ?? 0),
              ),
            ),
          ),
          h.div(
            { class: `settings-eq-stage ${styles.stage}` },
            () => {
              const geom = svgGeometry();
              return h.el(
                "svg",
                {
                  class: `settings-eq-canvas ${styles.canvas}`,
                  "aria-hidden": "true",
                  viewBox: `0 0 ${geom.width} ${geom.height}`,
                  preserveAspectRatio: "none",
                },
                ...geom.gridYs.map((y) =>
                  h.el("line", {
                    class:
                      y === geom.zeroY
                        ? `settings-eq-zero ${styles.zero}`
                        : `settings-eq-grid ${styles.grid}`,
                    x1: "0",
                    x2: String(geom.width),
                    y1: String(y),
                    y2: String(y),
                  }),
                ),
                ...geom.nodes.map((node) =>
                  h.el("rect", {
                    class: `settings-eq-bar ${styles.bar}`,
                    x: String(node.bar.x),
                    y: String(node.bar.y),
                    width: String(node.bar.width),
                    height: String(node.bar.height),
                    rx: "4",
                  }),
                ),
                h.el("path", { class: `settings-eq-area ${styles.area}`, d: geom.areaPath }),
                h.el("path", { class: `settings-eq-line ${styles.line}`, d: geom.linePath }),
                ...geom.nodes.map((node) =>
                  h.el("circle", {
                    class: `settings-eq-dot ${styles.dot}`,
                    cx: String(node.cx),
                    cy: String(node.cy),
                    r: "5",
                  }),
                ),
              );
            },
            h.div(
              { class: `settings-eq-faders ${styles.bandRow} ${styles.faders}` },
              ...EQUALIZER_FREQUENCIES.map((frequency, index) => {
                const freqLabel = formatFrequency(frequency);
                const id = `equalizer-band-${frequency}`;
                return h.div(
                  { class: `settings-eq-fader ${styles.fader}` },
                  h.input({
                    class: `settings-eq-slider ${styles.slider}`,
                    id,
                    "data-disabled": () => (state().enabled ? undefined : "true"),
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
            { class: `settings-eq-labels ${styles.bandRow}` },
            ...EQUALIZER_FREQUENCIES.map((frequency) =>
              h.label(
                { class: `settings-eq-freq ${styles.freq}`, for: `equalizer-band-${frequency}` },
                formatFrequency(frequency),
              ),
            ),
          ),
        ),
      ),
    );
  }),
);
