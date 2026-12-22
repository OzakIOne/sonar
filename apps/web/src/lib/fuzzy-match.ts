import { Option } from "effect";

const CONTIGUOUS_BASE = 1000;

export interface FuzzyMatch {
  readonly score: number;
  readonly positions: ReadonlyArray<number>;
}

const foldChar = (char: string): string =>
  char
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const isWordStart = (chars: ReadonlyArray<string>, index: number): boolean => {
  if (index === 0) return true;
  const previous = chars[index - 1] ?? " ";
  return /[\s\-_/·.,'’()]/u.test(previous);
};

const range = (start: number, length: number): ReadonlyArray<number> =>
  Array.from({ length }, (_, offset) => start + offset);

export const fuzzyMatch = (query: string, text: string): Option.Option<FuzzyMatch> => {
  const needle = Array.from(query.trim()).map(foldChar).join("").replace(/\s+/g, "");
  if (needle.length === 0) return Option.some({ score: 0, positions: [] });
  const chars = Array.from(text);
  const folded = chars.map(foldChar);
  const haystack = folded.join("");

  const contiguous = folded.length === haystack.length ? haystack.indexOf(needle) : -1;
  if (contiguous >= 0) {
    const startBonus = contiguous === 0 ? 60 : isWordStart(chars, contiguous) ? 40 : 0;
    return Option.some({
      score: CONTIGUOUS_BASE + startBonus + needle.length * 4 - Math.min(contiguous, 99),
      positions: range(contiguous, needle.length),
    });
  }

  const wanted = Array.from(needle);
  const latest: Array<number> = [];
  let limit = folded.length - 1;
  for (let step = wanted.length - 1; step >= 0; step -= 1) {
    while (limit >= 0 && folded[limit] !== wanted[step]) limit -= 1;
    if (limit < 0) return Option.none();
    latest[step] = limit;
    limit -= 1;
  }

  const positions: Array<number> = [];
  let score = 0;
  let cursor = 0;
  wanted.forEach((char, step) => {
    const bound = latest[step] ?? cursor;
    let found = -1;
    for (let index = cursor; index <= bound; index += 1) {
      if (folded[index] !== char) continue;
      if (found === -1) found = index;
      if (isWordStart(chars, index)) {
        found = index;
        break;
      }
    }
    const previous = positions.at(-1);
    const consecutive = previous !== undefined && found === previous + 1;
    score += 1 + (consecutive ? 6 : 0) + (isWordStart(chars, found) ? 8 : 0);
    score -= Math.min(3, found - cursor) * 0.5;
    positions.push(found);
    cursor = found + 1;
  });
  return Option.some({ score, positions });
};

export const isContiguousMatch = (match: FuzzyMatch): boolean => match.score >= CONTIGUOUS_BASE;
