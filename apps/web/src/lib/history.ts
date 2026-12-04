export interface HistoryEntry<Track extends { readonly id: string }> {
  readonly playId: string;
  readonly playedAt: string;
  readonly track: Track;
}

export type HistoryDayLabel =
  | { readonly kind: "today" }
  | { readonly kind: "yesterday" }
  | { readonly kind: "date"; readonly date: Date };

export interface HistoryDay<Track extends { readonly id: string }> {
  readonly key: string;
  readonly label: HistoryDayLabel;
  readonly tracks: ReadonlyArray<Track>;
}

const dayKey = (date: Date): string =>
  [
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

const labelOf = (options: { readonly date: Date; readonly now: Date }): HistoryDayLabel => {
  const key = dayKey(options.date);
  if (key === dayKey(options.now)) return { kind: "today" };
  const yesterday = new Date(
    options.now.getFullYear(),
    options.now.getMonth(),
    options.now.getDate() - 1,
  );
  if (key === dayKey(yesterday)) return { kind: "yesterday" };
  return { kind: "date", date: options.date };
};

export const groupHistoryByDay = <Track extends { readonly id: string }>(options: {
  readonly entries: ReadonlyArray<HistoryEntry<Track>>;
  readonly now: Date;
}): ReadonlyArray<HistoryDay<Track>> => {
  const days: Array<{ key: string; label: HistoryDayLabel; tracks: Array<Track> }> = [];
  for (const entry of options.entries) {
    const playedAt = new Date(entry.playedAt);
    if (Number.isNaN(playedAt.getTime())) continue;
    const key = dayKey(playedAt);
    const existing = days.find((day) => day.key === key);
    if (existing === undefined) {
      days.push({
        key,
        label: labelOf({ date: playedAt, now: options.now }),
        tracks: [entry.track],
      });
      continue;
    }
    if (existing.tracks.some((track) => track.id === entry.track.id)) continue;
    existing.tracks.push(entry.track);
  }
  return days;
};
