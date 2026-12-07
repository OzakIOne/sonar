import type { MediaType, Source } from "./types.ts";

export interface ParsedUrl {
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly itemId: string;
  /** Rebuilt from the provider's canonical host: the caller's string is never fetched. */
  readonly rawUrl: string;
  readonly needsResolve: boolean;
}

const SOURCES: ReadonlyArray<Source> = ["qobuz", "tidal", "deezer", "soundcloud"];

export const PROVIDER_HOSTS: Record<Source, ReadonlyArray<string>> = {
  qobuz: ["qobuz.com", "www.qobuz.com", "play.qobuz.com", "open.qobuz.com"],
  tidal: ["tidal.com", "www.tidal.com", "listen.tidal.com", "desktop.tidal.com"],
  deezer: ["deezer.com", "www.deezer.com", "link.deezer.com", "deezer.page.link", "dzr.page.link"],
  soundcloud: ["soundcloud.com", "www.soundcloud.com", "on.soundcloud.com", "m.soundcloud.com"],
};

const DEEZER_SHORT_HOSTS: ReadonlyArray<string> = [
  "deezer.page.link",
  "dzr.page.link",
  "link.deezer.com",
];

const QOBUZ_KINDS: ReadonlyArray<readonly [string, MediaType]> = [
  ["album", "album"],
  ["artist", "artist"],
  ["track", "track"],
  ["playlist", "playlist"],
  ["label", "label"],
  ["interpreter", "artist"],
];

const TIDAL_KINDS: ReadonlyArray<readonly [string, MediaType]> = [
  ["album", "album"],
  ["artist", "artist"],
  ["track", "track"],
  ["playlist", "playlist"],
];

const DEEZER_KINDS: ReadonlyArray<readonly [string, MediaType]> = [
  ["album", "album"],
  ["artist", "artist"],
  ["track", "track"],
  ["playlist", "playlist"],
];

const LASTFM_URL_REGEX = /^https?:\/\/www\.last\.fm\/user\/[\w-]+\/playlists\/[\w-]+(?:[?#]\S*)?$/;
const YOUTUBE_URL_REGEX =
  /^https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/watch\?(?:\S*&)?v=[-\w]+|youtu\.be\/[-\w]+)(?:[&#]\S*)?$/;
const SPOTIFY_URL_REGEX =
  /^https?:\/\/(?:open\.)?spotify\.com\/(?:intl-[a-z]{2}\/)?(?:track|album|playlist|artist)\/[-\w]+(?:[?#]\S*)?$/;
const APPLE_MUSIC_URL_REGEX =
  /^https?:\/\/music\.apple\.com\/[a-z]{2}\/(?:album|playlist|artist)\/(?:[-\w]+\/)?(?:\d+|[a-zA-Z0-9.]+)(?:[?#]\S*)?$/;
const DEEZER_STANDARD_LINK_REGEX =
  /(?<![\w./-])https:\/\/www\.deezer\.com\/[a-z]{2}\/(album|artist|playlist|track)\/(\d+)/;
const LOCALE_SEGMENT_REGEX = /^[a-z]{2}(?:-[a-z]{2})?$/;
const SEGMENT_REGEX = /^[-\w.]+$/;

const kindOf = (
  kinds: ReadonlyArray<readonly [string, MediaType]>,
  segment: string | undefined,
): MediaType | null => {
  if (segment === undefined) return null;
  const found = kinds.find(([name]) => name === segment);
  return found === undefined ? null : found[1];
};

const segmentsOf = (url: URL): ReadonlyArray<string> =>
  url.pathname.split("/").filter((segment) => segment.length > 0);

const withoutPrefix = (segments: ReadonlyArray<string>): ReadonlyArray<string> => {
  const [first, ...rest] = segments;
  if (first === undefined) return segments;
  return LOCALE_SEGMENT_REGEX.test(first) || first === "browse" ? rest : segments;
};

const lastSegmentOf = (segments: ReadonlyArray<string>): string | null => {
  const last = segments.at(-1);
  return last === undefined || !SEGMENT_REGEX.test(last) ? null : last;
};

// The first segment names the media type, so it can never be the id.
const lastIdSegmentOf = (segments: ReadonlyArray<string>): string | null =>
  lastSegmentOf(segments.slice(1));

const parseHttpUrl = (raw: string): URL | null => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return url.username === "" && url.password === "" ? url : null;
};

interface HostMatch {
  readonly source: Source;
  readonly host: string;
}

const matchOf = (hostname: string): HostMatch | null => {
  for (const source of SOURCES) {
    const host = PROVIDER_HOSTS[source].find((candidate) => candidate === hostname);
    if (host !== undefined) return { source, host };
  }
  return null;
};

const fetchUrlOf = (match: HostMatch, path: string): string => `https://${match.host}${path}`;

const parseQobuz = (url: URL, match: HostMatch): ParsedUrl | null => {
  const segments = withoutPrefix(segmentsOf(url));
  const kind = segments[0];
  const mediaType = kindOf(QOBUZ_KINDS, kind);
  const itemId = lastIdSegmentOf(segments);
  if (mediaType === null || itemId === null) return null;
  return {
    source: "qobuz",
    mediaType,
    itemId,
    rawUrl: fetchUrlOf(match, url.pathname),
    needsResolve: kind === "interpreter" && !/^\d+$/.test(itemId),
  };
};

const parseTidal = (url: URL, match: HostMatch): ParsedUrl | null => {
  const segments = withoutPrefix(segmentsOf(url));
  const mediaType = kindOf(TIDAL_KINDS, segments[0]);
  const itemId = lastIdSegmentOf(segments);
  if (mediaType === null || itemId === null) return null;
  return {
    source: "tidal",
    mediaType,
    itemId,
    rawUrl: fetchUrlOf(match, url.pathname),
    needsResolve: false,
  };
};

const parseDeezer = (url: URL, match: HostMatch): ParsedUrl | null => {
  if (DEEZER_SHORT_HOSTS.some((host) => host === match.host)) {
    const target = fetchUrlOf(match, url.pathname);
    return {
      source: "deezer",
      mediaType: "track",
      itemId: target,
      rawUrl: target,
      needsResolve: true,
    };
  }
  const segments = withoutPrefix(segmentsOf(url));
  const mediaType = kindOf(DEEZER_KINDS, segments[0]);
  const itemId = lastIdSegmentOf(segments);
  if (mediaType === null || itemId === null) return null;
  return {
    source: "deezer",
    mediaType,
    itemId,
    rawUrl: fetchUrlOf(match, url.pathname),
    needsResolve: false,
  };
};

const parseSoundcloud = (url: URL, match: HostMatch): ParsedUrl | null => {
  const path = url.pathname.replace(/\/+$/, "");
  if (path.length <= 1) return null;
  const resolved = fetchUrlOf(match, path);
  return {
    source: "soundcloud",
    mediaType: "track",
    itemId: resolved,
    rawUrl: resolved,
    needsResolve: true,
  };
};

export const isLastfmUrl = (url: string): boolean => LASTFM_URL_REGEX.test(url.trim());
export const isYoutubeUrl = (url: string): boolean => YOUTUBE_URL_REGEX.test(url.trim());
export const isSpotifyUrl = (url: string): boolean => SPOTIFY_URL_REGEX.test(url.trim());
export const isAppleMusicUrl = (url: string): boolean => APPLE_MUSIC_URL_REGEX.test(url.trim());

export const parseUrl = (rawUrl: string): ParsedUrl | null => {
  const url = parseHttpUrl(rawUrl.trim());
  if (url === null) return null;
  const match = matchOf(url.hostname);
  if (match === null) return null;
  switch (match.source) {
    case "qobuz":
      return parseQobuz(url, match);
    case "tidal":
      return parseTidal(url, match);
    case "deezer":
      return parseDeezer(url, match);
    case "soundcloud":
      return parseSoundcloud(url, match);
  }
};

export const extractDeezerDynamicInfo = (
  html: string,
): { mediaType: MediaType; itemId: string } | null => {
  const match = DEEZER_STANDARD_LINK_REGEX.exec(html);
  if (match === null) return null;
  const segment = match[1];
  const itemId = match[2];
  const mediaType = kindOf(DEEZER_KINDS, segment);
  if (mediaType === null || itemId === undefined) return null;
  return { mediaType, itemId };
};

export const extractQobuzInterpreterId = (html: string): string | null => {
  const match = /getSimilarArtist\(\s*'(\w+)'/.exec(html);
  return match?.[1] ?? null;
};
