import { Effect, Result, Schedule, Schema } from "effect";
import { DownloadDb, type DownloadDbError } from "./database.ts";
import { HttpClient, isRetryableStatus, type HttpClientError } from "./http-client.ts";
import { makeClient, type SourceClient } from "./clients.ts";
import type { SearchResultItem, Source, StreamripConfig } from "./types.ts";

export class LastfmError extends Schema.TaggedError<LastfmError>()("LastfmError", {
  message: Schema.String,
}) {}

export interface LastfmTrack {
  readonly title: string;
  readonly artist: string;
}

export interface LastfmFailure {
  readonly query: string;
  readonly title: string;
  readonly artist: string;
  readonly source: Source;
  readonly message: string;
}

export interface LastfmResolution {
  readonly query: string;
  readonly source: Source;
  readonly result: SearchResultItem | null;
}

const TRACK_CLASS = "playlisting-playlist-item__track-name";
const ARTIST_CLASS = "playlisting-playlist-item__artist-name";
const TAG_RE = /<[^>]*>/g;
const CLASS_ATTRIBUTE_RE = /(?:^|\s)class="([^"]*)"/;
const TITLE_ATTRIBUTE_RE = /(?:^|\s)title="([^"]*)"/;
const H1_RE = /<h1[^>]*class="[^"]*playlisting-playlist-header-title[^"]*"[^>]*>([^<]+)<\/h1>/;
const PAGINATION_RE = /href="(\?page=\d+)"/g;
const ENTITY_RE = /&(#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g;
const SEARCH_LIMIT = 5;
const RETRY_POLICY = Schedule.max([Schedule.exponential("50 millis"), Schedule.recurs(2)]);
const MAX_TRACKS = 5000;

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

type ItemField = "title" | "artist";

const fieldOf = (tag: string): ItemField | null => {
  const className = CLASS_ATTRIBUTE_RE.exec(tag)?.[1];
  if (className === undefined) return null;
  if (className.includes(TRACK_CLASS)) return "title";
  if (className.includes(ARTIST_CLASS)) return "artist";
  return null;
};

const titleOf = (tag: string): string | null => {
  const raw = TITLE_ATTRIBUTE_RE.exec(tag)?.[1];
  if (raw === undefined) return null;
  const decoded = decodeHtmlEntities(raw).trim();
  return decoded.length === 0 ? null : decoded;
};

const unpairedError = (pageUrl: string, unpaired: ReadonlyArray<string>): LastfmError =>
  new LastfmError({
    message: `Last.fm playlist ${pageUrl} has ${unpaired.length} track entr${unpaired.length === 1 ? "y" : "ies"} without both a title and an artist (${unpaired.join(", ")}); refusing to pair them by index`,
  });

const parseLastfmPage = (
  html: string,
  pageUrl: string,
): Effect.Effect<ReadonlyArray<LastfmTrack>, LastfmError> =>
  Effect.gen(function* () {
    const tracks: LastfmTrack[] = [];
    const unpaired: string[] = [];
    let pendingTitle: string | null = null;

    for (const tag of html.matchAll(TAG_RE)) {
      const field = fieldOf(tag[0]);
      if (field === null) continue;
      const value = titleOf(tag[0]);
      if (value === null) {
        unpaired.push(`<${field}> without a title attribute`);
        continue;
      }
      if (field === "title") {
        if (pendingTitle !== null) unpaired.push(pendingTitle);
        pendingTitle = value;
        continue;
      }
      if (pendingTitle === null) {
        unpaired.push(value);
        continue;
      }
      tracks.push({ title: pendingTitle, artist: value });
      pendingTitle = null;
    }
    if (pendingTitle !== null) unpaired.push(pendingTitle);

    if (unpaired.length > 0) return yield* Effect.fail(unpairedError(pageUrl, unpaired));
    return tracks;
  });

export const scrapeLastfmPlaylist = (
  url: string,
): Effect.Effect<{ name: string; tracks: ReadonlyArray<LastfmTrack> }, LastfmError, HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient;

    const fetchPage = (pageUrl: string) =>
      client.getText(pageUrl).pipe(
        Effect.retry({
          schedule: RETRY_POLICY,
          while: (error: HttpClientError) => isRetryableStatus(error.status),
        }),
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

    while (currentUrl !== null && !seenPages.has(currentUrl) && tracks.length < MAX_TRACKS) {
      seenPages.add(currentUrl);
      const pageStart = tracks.length;
      const html: string = yield* fetchPage(currentUrl);

      if (name === "Last.fm Playlist") {
        const h1 = H1_RE.exec(html);
        if (h1?.[1] !== undefined) name = decodeHtmlEntities(h1[1]).trim();
      }

      for (const track of yield* parseLastfmPage(html, currentUrl)) {
        const key = `${track.title}\u0000${track.artist}`;
        if (seenTracks.has(key)) continue;
        seenTracks.add(key);
        tracks.push(track);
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
    if (tracks.length >= MAX_TRACKS && currentUrl !== null) {
      return yield* Effect.fail(
        new LastfmError({
          message: `Last.fm playlist ${url} advertised more pages after ${tracks.length} tracks; refusing to return a truncated playlist`,
        }),
      );
    }
    return { name, tracks };
  });

interface LastfmCandidate {
  readonly client: SourceClient;
  readonly source: Source;
}

interface ResolvedTrack {
  readonly ok: true;
  readonly entry: LastfmResolution;
}

interface FailedTrack {
  readonly ok: false;
  readonly entry: LastfmResolution;
  readonly failure: LastfmFailure;
}

type TrackResolution = ResolvedTrack | FailedTrack;

const searchTracks = (
  candidate: LastfmCandidate,
  query: string,
): Effect.Effect<ReadonlyArray<SearchResultItem>, LastfmError, HttpClient> =>
  candidate.client.search("track", query, SEARCH_LIMIT).pipe(
    Effect.retry(RETRY_POLICY),
    Effect.mapError(
      (error) =>
        new LastfmError({
          message: `${candidate.source} search failed for "${query}": ${error.message}`,
        }),
    ),
  );

type SearchAttempt = Result.Result<ReadonlyArray<SearchResultItem>, LastfmError>;

const failureOf = (
  track: LastfmTrack,
  query: string,
  candidate: LastfmCandidate,
  attempt: SearchAttempt,
): LastfmFailure => ({
  query,
  title: track.title,
  artist: track.artist,
  source: candidate.source,
  message: Result.isFailure(attempt)
    ? attempt.failure.message
    : `${candidate.source} returned no match for "${query}"`,
});

const resolveTrack = (
  track: LastfmTrack,
  primary: LastfmCandidate,
  fallback: LastfmCandidate | null,
): Effect.Effect<TrackResolution, never, HttpClient> =>
  Effect.gen(function* () {
    const query = `${track.title} ${track.artist}`;

    const primaryAttempt = yield* Effect.result(searchTracks(primary, query));
    const bestPrimary = Result.isSuccess(primaryAttempt)
      ? (primaryAttempt.success[0] ?? null)
      : null;
    if (bestPrimary !== null) {
      return {
        ok: true,
        entry: { query, source: primary.source, result: bestPrimary },
      };
    }
    if (fallback === null) {
      return {
        ok: false,
        entry: { query, source: primary.source, result: null },
        failure: failureOf(track, query, primary, primaryAttempt),
      };
    }

    const fallbackAttempt = yield* Effect.result(searchTracks(fallback, query));
    const bestFallback = Result.isSuccess(fallbackAttempt)
      ? (fallbackAttempt.success[0] ?? null)
      : null;
    if (bestFallback !== null) {
      return {
        ok: true,
        entry: { query, source: fallback.source, result: bestFallback },
      };
    }
    return {
      ok: false,
      entry: { query, source: fallback.source, result: null },
      failure: failureOf(track, query, fallback, fallbackAttempt),
    };
  });

export const searchLastfmTracks = (input: {
  readonly playlistUrl: string;
  readonly config: StreamripConfig;
  readonly searchSource?: Source;
  readonly fallbackSource?: Source;
}): Effect.Effect<
  {
    name: string;
    resolved: ReadonlyArray<LastfmResolution>;
    failures: ReadonlyArray<LastfmFailure>;
  },
  LastfmError | DownloadDbError,
  HttpClient | DownloadDb
> =>
  Effect.gen(function* () {
    const playlist = yield* scrapeLastfmPlaylist(input.playlistUrl);
    const primarySource = input.searchSource ?? "qobuz";
    const fallbackSource = input.fallbackSource;
    const primary: LastfmCandidate = {
      client: makeClient(primarySource, input.config),
      source: primarySource,
    };
    const fallback: LastfmCandidate | null =
      fallbackSource === undefined
        ? null
        : { client: makeClient(fallbackSource, input.config), source: fallbackSource };
    const db = yield* DownloadDb;

    const resolutions = yield* Effect.forEach(
      playlist.tracks,
      (track) => resolveTrack(track, primary, fallback),
      { concurrency: 5 },
    );
    const resolved = resolutions.map((resolution) => resolution.entry);
    const failures = resolutions.flatMap((resolution) =>
      resolution.ok ? [] : [resolution.failure],
    );

    yield* Effect.forEach(
      failures,
      (failure) => db.markFailed({ source: failure.source, mediaType: "track", id: failure.query }),
      { discard: true },
    );

    if (failures.length === resolved.length) {
      const reasons = failures.map((failure) => failure.message).join("; ");
      return yield* Effect.fail(
        new LastfmError({
          message: `None of the ${resolved.length} last.fm tracks could be resolved (${reasons})`,
        }),
      );
    }
    return { name: playlist.name, resolved, failures };
  });

export const lastfmToDownloadIds = (
  playlistUrl: string,
  config: StreamripConfig,
  searchSource?: Source,
  fallbackSource?: Source,
): Effect.Effect<
  { name: string; tracks: ReadonlyArray<{ id: string; source: Source }>; failed: number },
  LastfmError | DownloadDbError,
  HttpClient | DownloadDb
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
    return { name: result.name, tracks, failed: result.failures.length };
  });
