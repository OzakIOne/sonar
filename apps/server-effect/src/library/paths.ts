import { extname, isAbsolute, join, relative, sep } from "node:path";

export const PEER_TRACK_PATH_PREFIX = "sonar-peer://";

export const isPeerTrackPath = (path: string): boolean => path.startsWith(PEER_TRACK_PATH_PREFIX);

const FORBIDDEN = /[/\\:*?"<>|]/g;

const stripControlCharacters = (value: string): string =>
  Array.from(value)
    .map((character) => (character.charCodeAt(0) < 32 ? "_" : character))
    .join("");

export const sanitizeSegment = (value: string): string => {
  const cleaned = stripControlCharacters(value).replace(FORBIDDEN, "_").replace(/\s+/g, " ").trim();
  const safe = cleaned
    .replace(/^\.+$/, "Unknown")
    .replace(/[. ]+$/, "")
    .trim();
  return safe.length === 0 ? "Unknown" : safe;
};

export const isInside = (root: string, candidate: string): boolean => {
  const relation = relative(root, candidate);
  return (
    relation === "" ||
    (relation !== ".." && !relation.startsWith(`..${sep}`) && !isAbsolute(relation))
  );
};

const pad = (value: number | null): string => String(value ?? 0).padStart(2, "0");

export const managedTrackPath = (input: {
  readonly libraryDir: string;
  readonly albumArtist: string;
  readonly year: number | null;
  readonly album: string;
  readonly trackNo: number | null;
  readonly title: string;
  readonly sourcePath: string;
}): string => {
  const year = input.year === null ? "0000" : String(input.year);
  const extension = extname(input.sourcePath).toLowerCase();
  return join(
    input.libraryDir,
    sanitizeSegment(input.albumArtist),
    `${year} - ${sanitizeSegment(input.album)}`,
    `${pad(input.trackNo)} ${sanitizeSegment(input.title)}${extension}`,
  );
};

export const managedVideoPath = (input: {
  readonly libraryDir: string;
  readonly title: string;
  readonly sourcePath: string;
}): string => {
  const extension = extname(input.sourcePath).toLowerCase();
  return join(input.libraryDir, "Videos", `${sanitizeSegment(input.title)}${extension}`);
};

export const uniquePath = (path: string, taken: (candidate: string) => boolean): string => {
  if (!taken(path)) return path;
  const extension = extname(path);
  const base = path.slice(0, path.length - extension.length);
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base} (${index})${extension}`;
    if (!taken(candidate)) return candidate;
  }
  return `${base} (${Date.now()})${extension}`;
};
