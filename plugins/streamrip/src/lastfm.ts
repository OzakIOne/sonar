import { Effect, Result, Schedule, Schema } from "effect";
import { HttpClient, isRetryableStatus, type HttpClientError } from "./http-client.ts";
import { makeClient, type SourceClient } from "./clients.ts";
import type { SearchResultItem, Source, StreamripConfig } from "./types.ts";

export class LastfmError extends Schema.TaggedError<
  LastfmError,
  { readonly brand: unique symbol }
>()("LastfmError", {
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
const TAG_RE = /<([a-zA-Z][-\w]*)\b([^>]*)>/g;
const ATTRIBUTE_RE = /([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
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

interface Attribute {
  readonly name: string;
  readonly value: string;
}

const attributesOf = (source: string): ReadonlyArray<Attribute> => {
  const attributes: Attribute[] = [];
  for (const match of source.matchAll(ATTRIBUTE_RE)) {
    attributes.push({ name: (match[1] ?? "").toLowerCase(), value: match[2] ?? match[3] ?? "" });
  }
  return attributes;
};

const attributeOf = (attributes: ReadonlyArray<Attribute>, name: string): string | null => {
  const found = attributes.find((attribute) => attribute.name === name);
  return found === undefined ? null : found.value;
};

const FIELD_CLASSES: ReadonlyArray<readonly [string, ItemField]> = [
  [TRACK_CLASS, "title"],
  [ARTIST_CLASS, "artist"],
];

const fieldOf = (attributes: ReadonlyArray<Attribute>): ItemField | null => {
  const classes = (attributeOf(attributes, "class") ?? "").split(/\s+/);
  const found = FIELD_CLASSES.find(([className]) => classes.includes(className));
  return found === undefined ? null : found[1];
};

const textOf = (value: string): string | null => {
  const text = decodeHtmlEntities(value).replace(/\s+/g, " ").trim();
  return text.length === 0 ? null : text;
};

const nestedTitle = (inner: string): string | null => {
  for (const tag of inner.matchAll(TAG_RE)) {
    const title = attributeOf(attributesOf(tag[2] ?? ""), "title");
    if (title !== null) return title;
  }
  return null;
};

const cellValueOf = (input: {
  readonly html: string;
  readonly lower: string;
  readonly tag: RegExpExecArray;
}): string | null => {
  const html = input.html;
  const tag = input.tag;
  const ownTitle = attributeOf(attributesOf(tag[2] ?? ""), "title");
  if (ownTitle !== null) return textOf(ownTitle);

  const openEnd = tag.index + tag[0].length;
  const closeAt = input.lower.indexOf(`</${(tag[1] ?? "").toLowerCase()}>`, openEnd);
  const inner = html.slice(openEnd, closeAt === -1 ? html.length : closeAt);
  const nested = nestedTitle(inner);
  return textOf(nested ?? inner.replace(TAG_RE, " "));
};

interface PageTracks {
  readonly tracks: ReadonlyArray<LastfmTrack>;
  readonly unpaired: ReadonlyArray<string>;
}

const pairTracks = (html: string): PageTracks => {
  const lower = html.toLowerCase();
  const tracks: LastfmTrack[] = [];
  const unpaired: string[] = [];
  let pendingTitle: string | null = null;

  for (const tag of html.matchAll(TAG_RE)) {
    const field = fieldOf(attributesOf(tag[2] ?? ""));
    if (field === null) continue;
    const value = cellValueOf({ html, lower, tag });
    if (value === null) {
      unpaired.push(`<${field}> without a title attribute or text`);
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
  return { tracks, unpaired };
};

const unpairedError = (pageUrl: string, unpaired: ReadonlyArray<string>): LastfmError =>
  new LastfmError({
    message: `Last.fm playlist ${pageUrl} has ${unpaired.length} track entr${unpaired.length === 1 ? "y" : "ies"} without both a title and an artist (${unpaired.join(", ")}); refusing to pair them by index`,
  });

const parseLastfmPage = (
  html: string,
  pageUrl: string,
): Effect.Effect<ReadonlyArray<LastfmTrack>, LastfmError> => {
  const parsed = pairTracks(html);
  return parsed.unpaired.length > 0
    ? Effect.fail(unpairedError(pageUrl, parsed.unpaired))
    : Effect.succeed(parsed.tracks);
};

const entryKeyOf = (track: LastfmTrack): string => `${track.title}\u0000${track.artist}`;

const addsNewEntry = (
  seen: ReadonlyMap<string, number>,
  pageTracks: ReadonlyArray<LastfmTrack>,
): boolean => {
  const remaining = new Map(seen);
  for (const track of pageTracks) {
    const key = entryKeyOf(track);
    const count = remaining.get(key) ?? 0;
    if (count === 0) return true;
    remaining.set(key, count - 1);
  }
  return false;
};

const recordEntries = (seen: Map<string, number>, pageTracks: ReadonlyArray<LastfmTrack>): void => {
  for (const track of pageTracks) {
    const key = entryKeyOf(track);
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
};

const advertisedPages = (html: string): ReadonlyArray<number> =>
  [...html.matchAll(PAGINATION_RE)]
    .map((page) => Number((page[1] ?? "").replace("?page=", "")))
    .filter((page) => Number.isInteger(page) && page > 0);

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
    const seen = new Map<string, number>();
    const baseUrl = url.split("?")[0] ?? url;
    let pageNo = 1;
    let lastPage = 1;
    let currentUrl: string | null = url;
    const seenPages = new Set<string>();

    while (currentUrl !== null && !seenPages.has(currentUrl)) {
      seenPages.add(currentUrl);
      const html: string = yield* fetchPage(currentUrl);

      if (name === "Last.fm Playlist") {
        const h1 = H1_RE.exec(html);
        if (h1?.[1] !== undefined) name = decodeHtmlEntities(h1[1]).trim();
      }

      const pageTracks = yield* parseLastfmPage(html, currentUrl);

      const advertised = advertisedPages(html);
      if (advertised.length > 0) lastPage = Math.max(lastPage, ...advertised);
      const hasNextPage = pageNo < lastPage;

      if (hasNextPage && !addsNewEntry(seen, pageTracks)) {
        return yield* Effect.fail(
          new LastfmError({
            message: `Last.fm playlist ${currentUrl} lists no new track but announces page ${lastPage}; refusing to return a truncated or looping playlist`,
          }),
        );
      }

      tracks.push(...pageTracks);
      recordEntries(seen, pageTracks);

      if (hasNextPage && tracks.length >= MAX_TRACKS) {
        return yield* Effect.fail(
          new LastfmError({
            message: `Last.fm playlist ${url} advertised more pages after ${tracks.length} tracks; refusing to return a truncated playlist`,
          }),
        );
      }

      if (hasNextPage) {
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
  candidate.client.search({ mediaType: "track", query, limit: SEARCH_LIMIT }).pipe(
    Effect.retry(RETRY_POLICY),
    Effect.mapError(
      (error) =>
        new LastfmError({
          message: `${candidate.source} search failed for "${query}": ${error.message}`,
        }),
    ),
  );

type SearchAttempt = Result.Result<ReadonlyArray<SearchResultItem>, LastfmError>;

const failureOf = (input: {
  readonly track: LastfmTrack;
  readonly query: string;
  readonly candidate: LastfmCandidate;
  readonly attempt: SearchAttempt;
}): LastfmFailure => ({
  query: input.query,
  title: input.track.title,
  artist: input.track.artist,
  source: input.candidate.source,
  message: Result.isFailure(input.attempt)
    ? input.attempt.failure.message
    : `${input.candidate.source} returned no match for "${input.query}"`,
});

const resolveTrack = (input: {
  readonly track: LastfmTrack;
  readonly primary: LastfmCandidate;
  readonly fallback: LastfmCandidate | null;
}): Effect.Effect<TrackResolution, never, HttpClient> =>
  Effect.gen(function* () {
    const track = input.track;
    const primary = input.primary;
    const fallback = input.fallback;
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
        failure: failureOf({ track, query, candidate: primary, attempt: primaryAttempt }),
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
      failure: failureOf({ track, query, candidate: fallback, attempt: fallbackAttempt }),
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
  LastfmError,
  HttpClient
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

    const resolutions = yield* Effect.forEach(
      playlist.tracks,
      (track) => resolveTrack({ track, primary, fallback }),
      { concurrency: 5 },
    );
    const resolved = resolutions.map((resolution) => resolution.entry);
    const failures = resolutions.flatMap((resolution) =>
      resolution.ok ? [] : [resolution.failure],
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

export const lastfmToDownloadIds = (input: {
  readonly playlistUrl: string;
  readonly config: StreamripConfig;
  readonly searchSource?: Source;
  readonly fallbackSource?: Source;
}): Effect.Effect<
  { name: string; tracks: ReadonlyArray<{ id: string; source: Source }>; failed: number },
  LastfmError,
  HttpClient
> =>
  Effect.gen(function* () {
    const config = input.config;
    const primary: Source =
      input.searchSource ?? (config.lastfm.source === "" ? "qobuz" : config.lastfm.source);
    const fallback: Source | undefined =
      input.fallbackSource ??
      (config.lastfm.fallbackSource === "" ? undefined : config.lastfm.fallbackSource);
    const result = yield* searchLastfmTracks({
      playlistUrl: input.playlistUrl,
      config,
      searchSource: primary,
      ...(fallback !== undefined ? { fallbackSource: fallback } : {}),
    });
    const tracks = result.resolved.flatMap((entry) =>
      entry.result === null ? [] : [{ id: entry.result.id, source: entry.source }],
    );
    return { name: result.name, tracks, failed: result.failures.length };
  });
