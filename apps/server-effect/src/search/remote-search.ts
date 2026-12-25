import { Clock, Context, Effect, Layer, Ref } from "effect";
import { integrationConfig } from "../auth/integration-settings.ts";
import { outboundUserAgent, ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { httpError, type HttpError } from "../http/problem.ts";
import { ownedAlbumIds, ownedArtistIds, ownedTrackIds } from "../library/ownership.ts";
import { PluginHost } from "../plugins/host.ts";
import { deezerProvider } from "./deezer.ts";
import {
  discogsProvider,
  discoverOnDiscogs,
  type DiscogsDiscoverItem,
  type DiscogsDiscoverQuery,
} from "./discogs.ts";
import { musicbrainzProvider } from "./musicbrainz.ts";
import { MusicBrainzLimiter } from "./musicbrainz-limiter.ts";
import type {
  RemoteHits,
  RemoteProviderName,
  RemoteSearchInput,
  RemoteSearchType,
  SearchProvider,
} from "./provider.ts";

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_CAPACITY = 500;

interface CacheEntry<Value> {
  readonly storedAt: number;
  readonly value: Value;
}

interface RemoteQuery extends RemoteSearchInput {
  readonly provider: RemoteProviderName;
}

const cacheKey = (query: RemoteQuery): string =>
  JSON.stringify([
    query.provider,
    query.query.trim().replace(/\s+/g, " ").toLowerCase(),
    [...query.types].sort(),
    query.limit,
  ]);

const discogsCacheKey = (query: DiscogsDiscoverQuery): string =>
  JSON.stringify([
    query.type,
    (query.q ?? "").trim().toLowerCase(),
    (query.genre ?? "").trim().toLowerCase(),
    (query.style ?? "").trim().toLowerCase(),
    (query.year ?? "").trim(),
    (query.label ?? "").trim().toLowerCase(),
    query.limit,
  ]);

const keepFresh = <Value>(input: {
  readonly cache: ReadonlyMap<string, CacheEntry<Value>>;
  readonly now: number;
  readonly key: string;
  readonly entry: CacheEntry<Value>;
}): ReadonlyMap<string, CacheEntry<Value>> => {
  const fresh = [...input.cache].filter(
    ([key, entry]) => key !== input.key && input.now - entry.storedAt < CACHE_TTL_MS,
  );
  return new Map([...fresh.slice(-(CACHE_CAPACITY - 1)), [input.key, input.entry]]);
};

export class RemoteSearch extends Context.Service<
  RemoteSearch,
  {
    readonly search: (
      query: RemoteQuery,
      effectiveConfig?: ServerConfigShape,
    ) => Effect.Effect<RemoteHits, HttpError>;
    readonly discoverDiscogs: (
      query: DiscogsDiscoverQuery,
      effectiveConfig?: ServerConfigShape,
    ) => Effect.Effect<ReadonlyArray<DiscogsDiscoverItem>, HttpError>;
  }
>()("sonar/search/RemoteSearch") {
  static readonly layer = Layer.effect(
    RemoteSearch,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const limiter = yield* MusicBrainzLimiter;
      const defaultUserAgent = outboundUserAgent(config);
      const providers: Readonly<Record<RemoteProviderName, SearchProvider>> = {
        deezer: deezerProvider({ apiUrl: config.deezerApiUrl }),
        discogs: discogsProvider({
          apiUrl: config.discogsApiUrl,
          token: config.discogsToken,
          userAgent: defaultUserAgent,
        }),
        musicbrainz: yield* musicbrainzProvider({
          apiUrl: config.musicbrainzApiUrl,
          userAgent: defaultUserAgent,
          throttle: limiter.throttle,
        }),
      };
      const cache = yield* Ref.make<ReadonlyMap<string, CacheEntry<RemoteHits>>>(new Map());
      const discogsCache = yield* Ref.make<
        ReadonlyMap<string, CacheEntry<ReadonlyArray<DiscogsDiscoverItem>>>
      >(new Map());

      const search = Effect.fn("RemoteSearch.search")(function* (
        query: RemoteQuery,
        effectiveConfig?: ServerConfigShape,
      ) {
        const activeConfig = effectiveConfig ?? config;
        if (!activeConfig.searchProviders.includes(query.provider)) {
          return yield* Effect.fail(
            httpError({
              status: 503,
              code: "provider_disabled",
              detail: `${query.provider} search is disabled on this server`,
            }),
          );
        }
        const key = cacheKey(query);
        const now = yield* Clock.currentTimeMillis;
        const cached = (yield* Ref.get(cache)).get(key);
        if (cached !== undefined && now - cached.storedAt < CACHE_TTL_MS) return cached.value;
        const activeUserAgent = outboundUserAgent(activeConfig);
        const provider =
          query.provider === "musicbrainz" && activeUserAgent !== defaultUserAgent
            ? yield* musicbrainzProvider({
                apiUrl: activeConfig.musicbrainzApiUrl,
                userAgent: activeUserAgent,
                throttle: limiter.throttle,
              })
            : query.provider === "discogs"
              ? discogsProvider({
                  apiUrl: activeConfig.discogsApiUrl,
                  token: activeConfig.discogsToken,
                  userAgent: activeUserAgent,
                })
              : providers[query.provider];
        const hits = yield* provider.search(query);
        const entry = { storedAt: now, value: hits };
        yield* Ref.update(cache, (current) => keepFresh({ cache: current, now, key, entry }));
        return hits;
      });

      const discoverDiscogs = Effect.fn("RemoteSearch.discoverDiscogs")(function* (
        query: DiscogsDiscoverQuery,
        effectiveConfig?: ServerConfigShape,
      ) {
        const activeConfig = effectiveConfig ?? config;
        if (!activeConfig.searchProviders.includes("discogs")) {
          return yield* Effect.fail(
            httpError({
              status: 503,
              code: "provider_disabled",
              detail: "discogs search is disabled on this server",
            }),
          );
        }
        const key = discogsCacheKey(query);
        const now = yield* Clock.currentTimeMillis;
        const cached = (yield* Ref.get(discogsCache)).get(key);
        if (cached !== undefined && now - cached.storedAt < CACHE_TTL_MS) return cached.value;
        const items = yield* discoverOnDiscogs({
          apiUrl: activeConfig.discogsApiUrl,
          token: activeConfig.discogsToken,
          userAgent: outboundUserAgent(activeConfig),
          query,
        });
        const entry = { storedAt: now, value: items };
        yield* Ref.update(discogsCache, (current) =>
          keepFresh({ cache: current, now, key, entry }),
        );
        return items;
      });

      return { search, discoverDiscogs };
    }),
  );
}

type AcquisitionVia = "streamrip" | "lidarr";

interface Acquisition {
  readonly via: AcquisitionVia;
  readonly reference: string;
}

export const searchRemote = Effect.fn("Search.remote")(function* (input: {
  readonly provider: RemoteProviderName;
  readonly query: string;
  readonly types: ReadonlyArray<RemoteSearchType>;
  readonly limit: number;
  readonly userId: string;
}) {
  const remote = yield* RemoteSearch;
  const plugins = yield* PluginHost;
  const effectiveConfig = yield* integrationConfig();
  const hits = yield* remote.search(
    {
      provider: input.provider,
      query: input.query,
      types: input.types,
      limit: input.limit,
    },
    effectiveConfig,
  );
  const streamripReady = plugins
    .list()
    .some(
      (plugin) =>
        plugin.id === "streamrip" &&
        plugin.enabled &&
        plugin.actions.some((action) => action.name === "download"),
    );
  const deezerAcquisition = (url: string): Acquisition | null =>
    input.provider === "deezer" && streamripReady ? { via: "streamrip", reference: url } : null;
  const albumAcquisition = (album: {
    readonly url: string;
    readonly providerId: string;
  }): Acquisition | null => {
    if (input.provider === "deezer") return deezerAcquisition(album.url);
    if (input.provider === "musicbrainz") return { via: "lidarr", reference: album.providerId };
    return null;
  };

  const [trackOwners, albumOwners, artistOwners] = yield* Effect.all([
    ownedTrackIds({ tracks: hits.tracks, userId: input.userId }),
    ownedAlbumIds(hits.albums),
    ownedArtistIds(hits.artists),
  ]);

  return {
    query: input.query,
    provider: input.provider,
    tracks: hits.tracks.map((track, index) => ({
      ...track,
      ownedId: trackOwners[index] ?? null,
      acquisition: deezerAcquisition(track.url),
    })),
    albums: hits.albums.map((album, index) => ({
      ...album,
      ownedId: albumOwners[index] ?? null,
      acquisition: albumAcquisition(album),
    })),
    artists: hits.artists.map((artist, index) => ({
      ...artist,
      ownedId: artistOwners[index] ?? null,
    })),
  };
});

export const discoverDiscogsRemote = Effect.fn("Search.discoverDiscogs")(function* (
  input: DiscogsDiscoverQuery,
) {
  const remote = yield* RemoteSearch;
  const effectiveConfig = yield* integrationConfig();
  const items = yield* remote.discoverDiscogs(input, effectiveConfig);
  const albumHits = items.filter((item) => item.type !== "artist");
  const artistHits = items.filter((item) => item.type === "artist");
  const [albumOwners, artistOwners] = yield* Effect.all([
    ownedAlbumIds(
      albumHits.map((item) => ({
        provider: "discogs" as const,
        providerId: item.id,
        title: item.title,
        artists: item.artists,
      })),
    ),
    ownedArtistIds(
      artistHits.map((item) => ({
        provider: "discogs" as const,
        providerId: item.id,
        name: item.title,
      })),
    ),
  ]);
  const ownedByKey = new Map<string, string | null>();
  albumHits.forEach((item, index) => {
    ownedByKey.set(`${item.type}:${item.id}`, albumOwners[index] ?? null);
  });
  artistHits.forEach((item, index) => {
    ownedByKey.set(`${item.type}:${item.id}`, artistOwners[index] ?? null);
  });
  return {
    items: items.map((item) => ({
      ...item,
      ownedId: ownedByKey.get(`${item.type}:${item.id}`) ?? null,
    })),
  };
});
