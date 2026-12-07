const PRINTABLE_ASCII = /^[\x20-\x7E]*$/;

const MAX_NAME_BYTES = 255;

const truncateBytes = (value: string, maxBytes: number): string => {
  let result = value;
  while (Buffer.byteLength(result, "utf8") > maxBytes) result = result.slice(0, -1);
  return result;
};

export const cleanFilename = (name: string, restrict = false): string => {
  let cleaned = name.replace(/[/\\?%*:|"<>]/g, "_").trim();
  if (restrict && !PRINTABLE_ASCII.test(cleaned)) {
    cleaned = cleaned.replace(/[^\x20-\x7E]/g, "");
  }
  const stripped = cleaned.replace(/^\.+/, "").replace(/\.+$/, "") || "Unknown";
  return truncateBytes(stripped, MAX_NAME_BYTES);
};

export const cleanFilepath = (path: string, restrict = false): string =>
  path
    .split(/[/\\]/)
    .map((segment) => cleanFilename(segment, restrict))
    .join("/");

export const truncatePath = (path: string, maxLength: number): string => {
  if (maxLength <= 0 || path.length <= maxLength) return path;
  return path.slice(0, maxLength);
};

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
): string =>
  format
    .replaceAll("{albumartist}", cleanFilename(meta.albumartist))
    .replaceAll("{title}", cleanFilename(meta.title))
    .replaceAll("{year}", meta.year)
    .replaceAll("{bit_depth}", meta.bitDepth !== null ? String(meta.bitDepth) : "Unknown")
    .replaceAll(
      "{sampling_rate}",
      meta.samplingRate !== null ? String(meta.samplingRate) : "Unknown",
    )
    .replaceAll("{container}", meta.container)
    .replaceAll("{id}", meta.id)
    .replaceAll("{albumcomposer}", cleanFilename(meta.albumcomposer ?? "") || "Unknown");
