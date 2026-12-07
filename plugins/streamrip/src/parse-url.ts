import type { MediaType, Source } from "./types.ts";

export interface ParsedUrl {
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly itemId: string;
  readonly rawUrl: string;
  readonly needsResolve?: boolean;
}

const GENERIC_URL_REGEX =
  /https?:\/\/(?:www|open|play|listen)?\.?(qobuz|tidal|deezer)\.com?(?:\/[a-z]{2}(?:-[a-z]{2})?)?(?:\/(?:browse\/)?(album|artist|track|playlist|label))(?:\/[-\w]+)*\/([-\w]+)/;
const SOUNDCLOUD_URL_REGEX = /https?:\/\/(?:www\.|on\.|m\.)?soundcloud\.com\/[-\w:/]+/;
const QOBUZ_INTERPRETER_URL_REGEX =
  /https?:\/\/www\.qobuz\.com\/\w\w-\w\w\/interpreter\/[-\w]+\/([-\w]+)/;
const DEEZER_DYNAMIC_URL_REGEX = /https:\/\/(?:deezer|dzr)\.page\.link\/\w+/;
const DEEZER_STANDARD_LINK_REGEX =
  /https:\/\/www\.deezer\.com\/[a-z]{2}\/(album|artist|playlist|track)\/(\d+)/;
const LASTFM_URL_REGEX = /https:\/\/www\.last\.fm\/user\/\w+\/playlists\/\w+/;
const YOUTUBE_URL_REGEX = /https:\/\/www\.youtube\.com\/watch\?v=[-\w]+/;
const SPOTIFY_URL_REGEX =
  /https:\/\/(?:open\.)?spotify\.com\/(track|album|playlist|artist)\/([-\w]+)/;
const APPLE_MUSIC_URL_REGEX =
  /https:\/\/music\.apple\.com\/[a-z]{2}\/(album|playlist|artist)\/(?:[-\w]+\/)?(\d+|[a-zA-Z0-9.]+)/;

const SOURCES: ReadonlyArray<Source> = ["qobuz", "tidal", "deezer", "soundcloud"];
const MEDIA_TYPES: ReadonlyArray<MediaType> = ["track", "album", "playlist", "artist", "label"];

const toSource = (value: string | undefined): Source | null =>
  SOURCES.find((source) => source === value) ?? null;

const toMediaType = (value: string | undefined): MediaType | null =>
  MEDIA_TYPES.find((mediaType) => mediaType === value) ?? null;

export const isLastfmUrl = (url: string): boolean => LASTFM_URL_REGEX.test(url.trim());
export const isYoutubeUrl = (url: string): boolean => YOUTUBE_URL_REGEX.test(url.trim());
export const isSpotifyUrl = (url: string): boolean => SPOTIFY_URL_REGEX.test(url.trim());
export const isAppleMusicUrl = (url: string): boolean => APPLE_MUSIC_URL_REGEX.test(url.trim());

export const parseUrl = (rawUrl: string): ParsedUrl | null => {
  const url = rawUrl.trim();

  const generic = GENERIC_URL_REGEX.exec(url);
  if (generic !== null) {
    const source = toSource(generic[1]);
    const mediaType = toMediaType(generic[2]);
    const itemId = generic[3];
    if (source === null || mediaType === null || itemId === undefined) return null;
    return { source, mediaType, itemId, rawUrl: url };
  }

  const qobuzInterpreter = QOBUZ_INTERPRETER_URL_REGEX.exec(url);
  if (qobuzInterpreter !== null) {
    const itemId = qobuzInterpreter[1];
    if (itemId === undefined) return null;
    if (/^\d+$/.test(itemId)) {
      return { source: "qobuz", mediaType: "artist", itemId, rawUrl: url };
    }
    return { source: "qobuz", mediaType: "artist", itemId, rawUrl: url, needsResolve: true };
  }

  const soundcloud = SOUNDCLOUD_URL_REGEX.exec(url);
  if (soundcloud !== null) {
    return {
      source: "soundcloud",
      mediaType: "track",
      itemId: soundcloud[0],
      rawUrl: url,
      needsResolve: true,
    };
  }

  const deezerDynamic = DEEZER_DYNAMIC_URL_REGEX.exec(url);
  if (deezerDynamic !== null) {
    return {
      source: "deezer",
      mediaType: "track",
      itemId: deezerDynamic[0],
      rawUrl: url,
      needsResolve: true,
    };
  }

  return null;
};

export const extractDeezerDynamicInfo = (
  html: string,
): { mediaType: MediaType; itemId: string } | null => {
  const match = DEEZER_STANDARD_LINK_REGEX.exec(html);
  if (match === null) return null;
  const mediaType = toMediaType(match[1]);
  const itemId = match[2];
  if (mediaType === null || itemId === undefined) return null;
  return { mediaType, itemId };
};

export const extractQobuzInterpreterId = (html: string): string | null => {
  const match = /getSimilarArtist\(\s*'(\w+)'/.exec(html);
  return match?.[1] ?? null;
};
