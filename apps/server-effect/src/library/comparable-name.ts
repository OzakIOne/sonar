const TYPOGRAPHY: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\u2018\u2019\u02bc]/gu, "'"],
  [/[\u201c\u201d]/gu, '"'],
  [/[\u2010-\u2015]/gu, "-"],
  [/\u2026/gu, "..."],
];

/** MusicBrainz writes `Guns N’ Roses`; most file tags write `Guns N' Roses`. */
export const comparableName = (value: string): string =>
  TYPOGRAPHY.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    value.normalize("NFD").replace(/\p{Diacritic}/gu, ""),
  )
    .trim()
    .toLowerCase();
