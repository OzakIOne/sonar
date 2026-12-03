import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const EQUALIZER_FREQUENCIES: ReadonlyArray<number> = [
  32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
];

export const EQUALIZER_MIN_DB = -12;
export const EQUALIZER_MAX_DB = 12;
export const EQUALIZER_Q = 1.4;

export const EqualizerPresetName = Schema.Literals([
  "flat",
  "bass",
  "vocal",
  "treble",
  "night",
  "custom",
]);
export type EqualizerPresetName = typeof EqualizerPresetName.Type;

export type BuiltinEqualizerPreset = Exclude<EqualizerPresetName, "custom">;

export const EQUALIZER_PRESETS: Readonly<Record<BuiltinEqualizerPreset, ReadonlyArray<number>>> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 4, 2, 0, 0, 0, 0, 1, 2],
  vocal: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
  treble: [-1, 0, 0, 0, 1, 2, 3, 5, 6, 6],
  night: [-3, -2, 0, 2, 3, 3, 1, -1, -3, -4],
};

export const BUILTIN_EQUALIZER_PRESETS: ReadonlyArray<BuiltinEqualizerPreset> = [
  "flat",
  "bass",
  "vocal",
  "treble",
  "night",
];

export const EqualizerStateSchema = Schema.Struct({
  enabled: Schema.Boolean,
  bands: Schema.Array(Schema.Number),
});

export type EqualizerState = typeof EqualizerStateSchema.Type;

const EqualizerStateJson = Schema.fromJsonString(EqualizerStateSchema);
const decodeEqualizerJson = Schema.decodeUnknownOption(EqualizerStateJson);
const encodeEqualizerJson = Schema.encodeSync(EqualizerStateJson);

export const clampBandGain = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.min(EQUALIZER_MAX_DB, Math.max(EQUALIZER_MIN_DB, value));
  return Math.round(clamped * 2) / 2;
};

export const defaultEqualizerState: EqualizerState = {
  enabled: false,
  bands: [...EQUALIZER_PRESETS.flat],
};

export const normalizeEqualizerBands = (bands: ReadonlyArray<number>): ReadonlyArray<number> =>
  EQUALIZER_FREQUENCIES.map((_, index) => clampBandGain(bands[index] ?? 0));

export const decodeEqualizerState = (raw: string | null): EqualizerState => {
  if (raw === null) return defaultEqualizerState;
  const decoded = decodeEqualizerJson(raw);
  if (Option.isNone(decoded)) return defaultEqualizerState;
  return {
    enabled: decoded.value.enabled,
    bands: normalizeEqualizerBands(decoded.value.bands),
  };
};

export const encodeEqualizerState = (state: EqualizerState): string =>
  encodeEqualizerJson({
    enabled: state.enabled,
    bands: normalizeEqualizerBands(state.bands),
  });

export const detectEqualizerPreset = (bands: ReadonlyArray<number>): EqualizerPresetName => {
  const normalized = normalizeEqualizerBands(bands);
  for (const preset of BUILTIN_EQUALIZER_PRESETS) {
    const target = EQUALIZER_PRESETS[preset];
    if (normalized.every((value, index) => value === (target[index] ?? 0))) {
      return preset;
    }
  }
  return "custom";
};

export const formatFrequency = (hz: number): string =>
  hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`;

export const formatGainDb = (gain: number): string => {
  const normalized = clampBandGain(gain);
  const rounded = Object.is(normalized, -0) ? 0 : normalized;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded} dB`;
};
