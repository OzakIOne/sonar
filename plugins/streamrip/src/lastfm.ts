import { Effect, Schema } from "effect";
import { HttpClient } from "./http-client.ts";
import { makeClient } from "./clients.ts";
import type { SearchResultItem, Source, StreamripConfig } from "./types.ts";

export class LastfmError extends Schema.TaggedError<LastfmError>()("LastfmError", {
  message: Schema.String,
}) {}

export interface LastfmTrack {
  readonly title: string;
  readonly artist: string;
}

const TITLE_RE = /title="([^"]+)"[^>]*class="[^"]*playlisting-playlist-item__track-name[^"]*"/g;
const ARTIST_RE = /title="([^"]+)"[^>]*class="[^"]*playlisting-playlist-item__artist-name[^"]*"/g;
const H1_RE = /<h1[^>]*class="[^"]*playlisting-playlist-header-title[^"]*"[^>]*>([^<]+)<\/h1>/;
const PAGINATION_RE = /href="(\?page=\d+)"/g;
const ENTITY_RE = /&(#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

const decodeEntity = (match: string): string => {
  const body = match.slice(1, -1);
  if (body.startsWith("#x") || body.startsWith("#X")) {
    const hex = Number.parseInt(body.slice(2), 16);
    return Number.isFinite(hex) && hex > 0 && hex <= 0x10ffff ? String.fromCodePoint(hex) : match;
  }
  if (body.startsWith("#")) {
    const decimal = Number.parseInt(body.slice(1), 10);
    return Number.isFinite(decimal) && decimal > 0 && decimal <= 0x10ffff
      ? String.fromCodePoint(decimal)
      : match;
  }
  return NAMED_ENTITIES[body.toLowerCase()] ?? match;
};

export const decodeHtmlEntities = (value: string): string =>
  value.replace(ENTITY_RE, (match: string) => decodeEntity(match));

export const scrapeLastfmPlaylist = (
  url: string,
): Effect.Effect<{ name: string; tracks: ReadonlyArray<LastfmTrack> }, LastfmError, HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient;

    const fetchPage = (pageUrl: string) =>
      client
        .getText(pageUrl)
        .pipe(
          Effect.mapError(
            (err) => new LastfmError({ message: `Failed to fetch ${pageUrl}: ${err.message}` }),
          ),
        );

    let name = "Last.fm Playlist";
    const tracks: LastfmTrack[] = [];
    const baseUrl = url.split("?")[0] ?? url;
    let pageNo = 1;
    let lastPage = 1;
    let currentUrl: string | null = url;
    const seenPages = new Set<string>();
    const seenTracks = new Set<string>();

    while (currentUrl !== null && !seenPages.has(currentUrl) && tracks.length < 5000) {
      seenPages.add(currentUrl);
      const pageStart = tracks.length;
      const html: string = yield* fetchPage(currentUrl);

      if (name === "Last.fm Playlist") {
        const h1 = H1_RE.exec(html);
        if (h1?.[1] !== undefined) name = decodeHtmlEntities(h1[1]).trim();
      }

      const titles: string[] = [];
      let m: RegExpExecArray | null;
      TITLE_RE.lastIndex = 0;
      while ((m = TITLE_RE.exec(html)) !== null) {
        if (m[1] !== undefined) titles.push(decodeHtmlEntities(m[1]));
      }
      const artists: string[] = [];
      ARTIST_RE.lastIndex = 0;
      while ((m = ARTIST_RE.exec(html)) !== null) {
        if (m[1] !== undefined) artists.push(decodeHtmlEntities(m[1]));
      }
      const pairCount = Math.min(titles.length, artists.length);
      for (let i = 0; i < pairCount; i++) {
        const title = titles[i];
        const artist = artists[i];
        if (title === undefined || artist === undefined) continue;
        const key = `${title}\u0000${artist}`;
        if (seenTracks.has(key)) continue;
        seenTracks.add(key);
        tracks.push({ title, artist });
      }

      const advertised = [...html.matchAll(PAGINATION_RE)]
        .map((page) => Number((page[1] ?? "").replace("?page=", "")))
        .filter((page) => Number.isInteger(page) && page > 0);
      if (advertised.length > 0) lastPage = Math.max(lastPage, ...advertised);
      if (tracks.length === pageStart) lastPage = pageNo;

      if (pageNo < lastPage) {
        pageNo += 1;
        currentUrl = `${baseUrl}?page=${pageNo}`;
      } else {
        currentUrl = null;
      }
    }

    if (tracks.length === 0) {
      return yield* Effect.fail(
        new LastfmError({
          message: "No tracks found in last.fm playlist (page structure may have changed)",
        }),
      );
    }
    return { name, tracks };
  });

export const searchLastfmTracks = (input: {
  readonly playlistUrl: string;
  readonly config: StreamripConfig;
  readonly searchSource?: "qobuz" | "tidal" | "deezer" | "soundcloud";
  readonly fallbackSource?: "qobuz" | "tidal" | "deezer" | "soundcloud";
}): Effect.Effect<
  {
    name: string;
    resolved: ReadonlyArray<{
      query: string;
      source: Source;
      result: SearchResultItem | null;
    }>;
  },
  LastfmError,
  HttpClient
> =>
  Effect.gen(function* () {
    const playlist = yield* scrapeLastfmPlaylist(input.playlistUrl);
    const primarySource = input.searchSource ?? "qobuz";
    const fallbackSource = input.fallbackSource;
    const primaryClient = makeClient(primarySource, input.config);
    const fallbackClient =
      fallbackSource !== undefined ? makeClient(fallbackSource, input.config) : null;

    const resolveOne = (track: LastfmTrack) => {
      const query = `${track.title} ${track.artist}`;
      return Effect.gen(function* () {
        const primaryResults = yield* primaryClient
          .search("track", query, 5)
          .pipe(Effect.mapError((e) => new LastfmError({ message: e.message })));
        const primaryBest = primaryResults[0] ?? null;
        if (primaryBest !== null) return { query, source: primarySource, result: primaryBest };
        if (fallbackClient === null || fallbackSource === undefined) {
          return { query, source: primarySource, result: null };
        }
        const fallbackResults = yield* fallbackClient
          .search("track", query, 5)
          .pipe(Effect.mapError((e) => new LastfmError({ message: e.message })));
        return { query, source: fallbackSource, result: fallbackResults[0] ?? null };
      }).pipe(Effect.catch(() => Effect.succeed({ query, source: primarySource, result: null })));
    };

    const resolved = yield* Effect.forEach(playlist.tracks, resolveOne, { concurrency: 5 });
    return { name: playlist.name, resolved };
  });

export const lastfmToDownloadIds = (
  playlistUrl: string,
  config: StreamripConfig,
  searchSource?: "qobuz" | "tidal" | "deezer" | "soundcloud",
  fallbackSource?: "qobuz" | "tidal" | "deezer" | "soundcloud",
): Effect.Effect<
  { name: string; tracks: ReadonlyArray<{ id: string; source: Source }>; missing: number },
  LastfmError,
  HttpClient
> =>
  Effect.gen(function* () {
    const primary: Source =
      searchSource ?? (config.lastfm.source === "" ? "qobuz" : config.lastfm.source);
    const fallback: Source | undefined =
      fallbackSource ??
      (config.lastfm.fallbackSource === "" ? undefined : config.lastfm.fallbackSource);
    const result = yield* searchLastfmTracks({
      playlistUrl,
      config,
      searchSource: primary,
      ...(fallback !== undefined ? { fallbackSource: fallback } : {}),
    });
    const tracks = result.resolved.flatMap((entry) =>
      entry.result === null ? [] : [{ id: entry.result.id, source: entry.source }],
    );
    return {
      name: result.name,
      tracks,
      missing: result.resolved.length - tracks.length,
    };
  });
