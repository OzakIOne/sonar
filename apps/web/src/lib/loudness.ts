export const TARGET_LOUDNESS_LUFS = -14;
export const MIN_NORMALIZATION_DB = -12;
export const MAX_NORMALIZATION_DB = 12;

export interface LoudnessInfo {
  readonly loudnessLufs?: number | null | undefined;
  readonly loudnessPeakDb?: number | null | undefined;
}

export const normalizationGainDb = (track: LoudnessInfo | null | undefined): number => {
  const lufs = track?.loudnessLufs;
  if (lufs === null || lufs === undefined || !Number.isFinite(lufs)) return 0;
  let gainDb = Math.min(
    MAX_NORMALIZATION_DB,
    Math.max(MIN_NORMALIZATION_DB, TARGET_LOUDNESS_LUFS - lufs),
  );
  const peakDb = track?.loudnessPeakDb;
  if (peakDb !== null && peakDb !== undefined && Number.isFinite(peakDb)) {
    const maxSafeDb = -peakDb;
    if (gainDb > maxSafeDb) gainDb = maxSafeDb;
  }
  return Math.min(MAX_NORMALIZATION_DB, Math.max(MIN_NORMALIZATION_DB, gainDb));
};

export const normalizationLinearGain = (
  track: LoudnessInfo | null | undefined,
  enabled: boolean,
): number => {
  if (!enabled) return 1;
  const gainDb = normalizationGainDb(track);
  if (gainDb === 0) return 1;
  return 10 ** (gainDb / 20);
};
