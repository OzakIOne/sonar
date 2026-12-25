import { Effect, Predicate, Schema } from "effect";
import {
  fetchJson,
  providerUnavailable,
  wants,
  type RemoteAlbumHit,
  type RemoteArtistHit,
  type RemoteSearchInput,
  type SearchProvider,
} from "./provider.ts";

const DISCOGS_WEB_ORIGIN = "https://www.discogs.com";

export const DiscogsResourceType = Schema.Literals(["master", "release", "artist"]);
export type DiscogsResourceType = typeof DiscogsResourceType.Type;

export interface DiscogsDiscoverQuery {
  readonly q?: string | undefined;
  readonly genre?: string | undefined;
  readonly style?: string | undefined;
  readonly year?: string | undefined;
  readonly label?: string | undefined;
  readonly type: DiscogsResourceType;
  readonly limit: number;
}

export interface DiscogsDiscoverItem {
  readonly id: string;
  readonly type: DiscogsResourceType;
  readonly title: string;
  readonly artists: ReadonlyArray<string>;
  readonly year: number | null;
  readonly genres: ReadonlyArray<string>;
  readonly styles: ReadonlyArray<string>;
  readonly label: string | null;
  readonly format: string | null;
  readonly country: string | null;
  readonly coverUrl: string | null;
  readonly url: string;
}

const StringOrNumber = Schema.Union([Schema.String, Schema.Number]);

const DiscogsResultItem = Schema.Struct({
  id: StringOrNumber,
  type: Schema.optional(Schema.String),
  title: Schema.String,
  uri: Schema.optional(Schema.String),
  year: Schema.optional(Schema.NullOr(StringOrNumber)),
  thumb: Schema.optional(Schema.NullOr(Schema.String)),
  cover_image: Schema.optional(Schema.NullOr(Schema.String)),
  genre: Schema.optional(Schema.Array(Schema.String)),
  style: Schema.optional(Schema.Array(Schema.String)),
  label: Schema.optional(Schema.Array(Schema.String)),
  format: Schema.optional(Schema.Array(Schema.String)),
  country: Schema.optional(Schema.NullOr(Schema.String)),
});

const DiscogsSearchPage = Schema.Struct({
  results: Schema.Array(DiscogsResultItem),
});

type DiscogsRawItem = typeof DiscogsResultItem.Type;

const cleanImage = (raw: string | null | undefined): string | null => {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.endsWith("spacer.gif")) return null;
  return trimmed;
};

const imageOf = (item: DiscogsRawItem): string | null =>
  cleanImage(item.cover_image) ?? cleanImage(item.thumb);

const parseYear = (raw: string | number | null | undefined): number | null => {
  if (raw === undefined || raw === null) return null;
  const parsed = Predicate.isNumber(raw) ? raw : Number(raw.slice(0, 4));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const stripDiscogsSuffix = (name: string): string => name.replace(/\s*\(\d+\)$/, "").trim();

const splitArtistTitle = (
  rawTitle: string,
): { readonly artists: ReadonlyArray<string>; readonly title: string } => {
  const separator = rawTitle.indexOf(" - ");
  if (separator <= 0) return { artists: [], title: rawTitle.trim() };
  const artistPart = stripDiscogsSuffix(rawTitle.slice(0, separator));
  const titlePart = rawTitle.slice(separator + 3).trim();
  if (artistPart.length === 0 || titlePart.length === 0) {
    return { artists: [], title: rawTitle.trim() };
  }
  return { artists: [artistPart], title: titlePart };
};

const webUrlOf = (item: DiscogsRawItem, fallbackType: DiscogsResourceType): string => {
  const uri = item.uri?.trim();
  if (uri !== undefined && uri.length > 0) {
    if (uri.startsWith("http://") || uri.startsWith("https://")) return uri;
    return `${DISCOGS_WEB_ORIGIN}${uri.startsWith("/") ? uri : `/${uri}`}`;
  }
  return `${DISCOGS_WEB_ORIGIN}/${fallbackType}/${String(item.id)}`;
};

const headersFor = (input: { readonly token: string; readonly userAgent: string }) => ({
  authorization: `Discogs token=${input.token}`,
  "user-agent": input.userAgent,
});

const fetchDiscogsPage = (input: {
  readonly apiUrl: string;
  readonly token: string;
  readonly userAgent: string;
  readonly params: URLSearchParams;
}) =>
  fetchJson({
    label: "Discogs",
    url: `${input.apiUrl}/database/search?${input.params.toString()}`,
    headers: headersFor({ token: input.token, userAgent: input.userAgent }),
    schema: DiscogsSearchPage,
    throttleRetry: { times: 1, delayMs: 1_500 },
  });

export const discogsProvider = (input: {
  readonly apiUrl: string;
  readonly token: string | undefined;
  readonly userAgent: string;
}): SearchProvider => {
  const requireToken = () => {
    const token = input.token?.trim() ?? "";
    if (token.length === 0) {
      return Effect.fail(providerUnavailable("Discogs token is not configured"));
    }
    return Effect.succeed(token);
  };

  const albums = (search: RemoteSearchInput, token: string) =>
    fetchDiscogsPage({
      apiUrl: input.apiUrl,
      token,
      userAgent: input.userAgent,
      params: new URLSearchParams({
        q: search.query,
        type: "master",
        per_page: String(search.limit),
      }),
    }).pipe(
      Effect.map((page) =>
        page.results.map((item): RemoteAlbumHit => {
          const parsed = splitArtistTitle(item.title);
          return {
            provider: "discogs",
            providerId: String(item.id),
            title: parsed.title,
            artists: parsed.artists,
            year: parseYear(item.year),
            releaseType: item.format?.[0]?.toLowerCase() ?? null,
            trackCount: null,
            url: webUrlOf(item, "master"),
            coverUrl: imageOf(item),
          };
        }),
      ),
    );

  const artists = (search: RemoteSearchInput, token: string) =>
    fetchDiscogsPage({
      apiUrl: input.apiUrl,
      token,
      userAgent: input.userAgent,
      params: new URLSearchParams({
        q: search.query,
        type: "artist",
        per_page: String(search.limit),
      }),
    }).pipe(
      Effect.map((page) =>
        page.results.map((item): RemoteArtistHit => ({
          provider: "discogs",
          providerId: String(item.id),
          name: stripDiscogsSuffix(item.title),
          disambiguation: null,
          url: webUrlOf(item, "artist"),
          imageUrl: imageOf(item),
        })),
      ),
    );

  return {
    search: (search) =>
      Effect.gen(function* () {
        const token = yield* requireToken();
        return yield* Effect.all(
          {
            tracks: Effect.succeed([]),
            albums: wants({ types: search.types, type: "album" })
              ? albums(search, token)
              : Effect.succeed([]),
            artists: wants({ types: search.types, type: "artist" })
              ? artists(search, token)
              : Effect.succeed([]),
          },
          { concurrency: "unbounded" },
        );
      }),
  };
};

export const discoverOnDiscogs = (input: {
  readonly apiUrl: string;
  readonly token: string | undefined;
  readonly userAgent: string;
  readonly query: DiscogsDiscoverQuery;
}) =>
  Effect.gen(function* () {
    const token = input.token?.trim() ?? "";
    if (token.length === 0) {
      return yield* Effect.fail(providerUnavailable("Discogs token is not configured"));
    }
    const params = new URLSearchParams({
      type: input.query.type,
      per_page: String(input.query.limit),
    });
    if (input.query.q !== undefined && input.query.q.length > 0) params.set("q", input.query.q);
    if (input.query.genre !== undefined && input.query.genre.length > 0) {
      params.set("genre", input.query.genre);
    }
    if (input.query.style !== undefined && input.query.style.length > 0) {
      params.set("style", input.query.style);
    }
    if (input.query.year !== undefined && input.query.year.length > 0) {
      params.set("year", input.query.year);
    }
    if (input.query.label !== undefined && input.query.label.length > 0) {
      params.set("label", input.query.label);
    }
    const page = yield* fetchDiscogsPage({
      apiUrl: input.apiUrl,
      token,
      userAgent: input.userAgent,
      params,
    });
    return page.results.map((item): DiscogsDiscoverItem => {
      const resourceType: DiscogsResourceType =
        item.type === "artist" || item.type === "release" || item.type === "master"
          ? item.type
          : input.query.type;
      const parsed =
        resourceType === "artist"
          ? { artists: [] as ReadonlyArray<string>, title: stripDiscogsSuffix(item.title) }
          : splitArtistTitle(item.title);
      return {
        id: String(item.id),
        type: resourceType,
        title: parsed.title,
        artists: parsed.artists,
        year: parseYear(item.year),
        genres: item.genre ?? [],
        styles: item.style ?? [],
        label: item.label?.[0] ?? null,
        format: item.format?.[0] ?? null,
        country: item.country ?? null,
        coverUrl: imageOf(item),
        url: webUrlOf(item, resourceType),
      };
    });
  });
