export const DAY_MS = 86_400_000;
export const MAX_WINDOW_DAYS = 365;

export interface ReleaseWindow {
  readonly from: string;
  readonly to: string;
}

export const calendarDay = (millis: number): string => new Date(millis).toISOString().slice(0, 10);

/** A release can be known by its year or month only: `2027` belongs to any window touching 2027. */
export const inWindow = (input: {
  readonly releaseDate: string | null;
  readonly window: ReleaseWindow;
}): boolean => {
  if (input.releaseDate === null) return true;
  const precision = input.releaseDate.length;
  return (
    input.releaseDate >= input.window.from.slice(0, precision) &&
    input.releaseDate <= input.window.to.slice(0, precision)
  );
};
