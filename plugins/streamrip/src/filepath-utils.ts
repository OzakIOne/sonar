const MAX_NAME_BYTES = 255;

const truncateBytes = (value: string, maxBytes: number): string => {
  let result = "";
  let bytes = 0;
  for (const character of value) {
    const size = Buffer.byteLength(character, "utf8");
    if (bytes + size > maxBytes) break;
    bytes += size;
    result += character;
  }
  return result;
};

// NFD leaves these undecoded, so they need a written-out replacement.
const ASCII_FOLDS: ReadonlyArray<readonly [string, string]> = [
  ["ß", "ss"],
  ["æ", "ae"],
  ["Æ", "AE"],
  ["œ", "oe"],
  ["Œ", "OE"],
  ["ø", "o"],
  ["Ø", "O"],
  ["ł", "l"],
  ["Ł", "L"],
  ["đ", "d"],
  ["Đ", "D"],
  ["ð", "d"],
  ["Ð", "D"],
  ["þ", "th"],
  ["Þ", "Th"],
];

const fold = (value: string): string =>
  ASCII_FOLDS.reduce((folded, [from, to]) => folded.replaceAll(from, to), value);

const restrictToAscii = (value: string): string =>
  fold(value.normalize("NFD").replace(/\p{Diacritic}/gu, "")).replace(/[^\x20-\x7E]/g, "");

export const cleanFilename = (name: string, restrict = false): string => {
  const cleaned = name.replace(/[/\\?%*:|"<>]/g, "_").trim();
  if (cleaned === "") return "Unknown";
  const undotted = cleaned.replace(/^\.+/, "").replace(/\.+$/, "");
  if (undotted === "") return "Unknown";
  const restricted = restrict ? restrictToAscii(undotted) : undotted;
  if (restricted === "") return "Unknown";
  return truncateBytes(restricted, MAX_NAME_BYTES);
};

// A separator with nothing around it names no directory: leading, trailing and doubled
// separators are dropped instead of becoming an `Unknown` folder.
export const cleanFilepath = (path: string, restrict = false): string =>
  path
    .split(/[/\\]/)
    .filter((segment) => segment.length > 0)
    .map((segment) => cleanFilename(segment, restrict))
    .join("/");

export const truncatePath = (path: string, maxLength: number): string => {
  if (maxLength <= 0) return path;
  const codePoints = Array.from(path);
  if (codePoints.length <= maxLength) return path;
  return codePoints.slice(0, maxLength).join("");
};

const FOLDER_PLACEHOLDER_RE =
  /\{(albumartist|title|year|bit_depth|sampling_rate|container|id|albumcomposer)\}/g;

export const formatTrackPath = (
  format: string,
  meta: {
    id: string;
    tracknumber: number;
    artist: string;
    albumartist: string;
    composer: string | null;
    title: string;
    albumcomposer: string | null;
    explicit: boolean;
  },
): string => {
  const values: Record<string, string> = {
    id: meta.id,
    tracknumber: String(meta.tracknumber),
    artist: meta.artist,
    albumartist: meta.albumartist,
    composer: meta.composer ?? "Unknown",
    title: meta.title,
    albumcomposer: meta.albumcomposer ?? "Unknown",
    explicit: meta.explicit ? " (Explicit) " : "",
  };
  return format.replace(
    /\{(\w+)(?::0?(\d+)[dD]?)?\}/g,
    (placeholder, key: string, padding: string | undefined) => {
      const value = values[key];
      if (value === undefined) return placeholder;
      return padding === undefined ? value : value.padStart(Number(padding), "0");
    },
  );
};

export const formatFolderPath = (
  format: string,
  meta: {
    albumartist: string;
    title: string;
    year: string;
    bitDepth: number | null;
    samplingRate: number | null;
    container: string;
    id: string;
    albumcomposer: string | null;
  },
): string => {
  const values: Record<string, string> = {
    albumartist: cleanFilename(meta.albumartist),
    title: cleanFilename(meta.title),
    year: meta.year,
    bit_depth: meta.bitDepth !== null ? String(meta.bitDepth) : "Unknown",
    sampling_rate: meta.samplingRate !== null ? String(meta.samplingRate) : "Unknown",
    container: meta.container,
    id: meta.id,
    albumcomposer: cleanFilename(meta.albumcomposer ?? ""),
  };
  return format.replace(FOLDER_PLACEHOLDER_RE, (placeholder, key: string) => {
    const value = values[key];
    if (value === undefined) return placeholder;
    return value;
  });
};
