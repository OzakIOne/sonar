const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export const isRecordingMbid = (value: string): boolean => MBID.test(value);

export const recordingMbid = (value: string | undefined): string | null => {
  const normalized = value?.trim().toLowerCase();
  return normalized !== undefined && isRecordingMbid(normalized) ? normalized : null;
};
