import { Clock, Context, Effect, Layer, Ref } from "effect";
import { integrationConfig } from "../auth/integration-settings.ts";
import { outboundUserAgent, ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
import { httpError, type HttpError } from "../http/problem.ts";
import { ownedAlbumIds, ownedArtistIds, ownedTrackIds } from "../library/ownership.ts";
import { PluginHost } from "../plugins/host.ts";
import { deezerProvider } from "./deezer.ts";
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

interface CacheEntry {
  readonly storedAt: number;
  readonly hits: RemoteHits;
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

const keepFresh = (input: {
  readonly cache: ReadonlyMap<string, CacheEntry>;
  readonly now: number;
  readonly key: string;
  readonly entry: CacheEntry;
}): ReadonlyMap<string, CacheEntry> => {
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
        musicbrainz: yield* musicbrainzProvider({
          apiUrl: config.musicbrainzApiUrl,
          userAgent: defaultUserAgent,
          throttle: limiter.throttle,
        }),
      };
      const cache = yield* Ref.make<ReadonlyMap<string, CacheEntry>>(new Map());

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
        if (cached !== undefined && now - cached.storedAt < CACHE_TTL_MS) return cached.hits;
        const activeUserAgent = outboundUserAgent(activeConfig);
        const provider =
          query.provider === "musicbrainz" && activeUserAgent !== defaultUserAgent
            ? yield* musicbrainzProvider({
                apiUrl: activeConfig.musicbrainzApiUrl,
                userAgent: activeUserAgent,
                throttle: limiter.throttle,
              })
            : providers[query.provider];
        const hits = yield* provider.search(query);
        const entry = { storedAt: now, hits };
        yield* Ref.update(cache, (current) => keepFresh({ cache: current, now, key, entry }));
        return hits;
      });

      return { search };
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
    return { via: "lidarr", reference: album.providerId };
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
