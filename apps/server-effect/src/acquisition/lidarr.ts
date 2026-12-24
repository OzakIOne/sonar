import { readBoundedText } from "@sonar/contract/bounded-body";
import { Effect, Option, Schema } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { comparableName } from "../library/comparable-name.ts";
import { httpError } from "../http/problem.ts";
import type { DiscoverResult } from "./providers.ts";

const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

const Statistics = Schema.Struct({
  trackCount: Schema.optional(Schema.Number),
  trackFileCount: Schema.optional(Schema.Number),
});

const AlbumResource = Schema.Struct({
  id: Schema.optional(Schema.Number),
  title: Schema.optional(Schema.String),
  foreignAlbumId: Schema.optional(Schema.String),
  albumType: Schema.optional(Schema.String),
  releaseDate: Schema.optional(Schema.String),
  duration: Schema.optional(Schema.Number),
  monitored: Schema.optional(Schema.Boolean),
  foreignArtistId: Schema.optional(Schema.String),
  artist: Schema.optional(
    Schema.Struct({
      artistName: Schema.optional(Schema.String),
      foreignArtistId: Schema.optional(Schema.String),
    }),
  ),
  statistics: Schema.optional(Statistics),
});

const ArtistResource = Schema.Struct({
  id: Schema.optional(Schema.Number),
  artistName: Schema.optional(Schema.String),
  foreignArtistId: Schema.optional(Schema.String),
  monitored: Schema.optional(Schema.Boolean),
});

const AlbumList = Schema.Array(AlbumResource);
const ArtistList = Schema.Array(ArtistResource);

const ProfileList = Schema.Array(
  Schema.Struct({
    id: Schema.optional(Schema.Number),
    name: Schema.optional(Schema.String),
  }),
);

const RootFolderList = Schema.Array(
  Schema.Struct({
    id: Schema.optional(Schema.Number),
    path: Schema.optional(Schema.String),
  }),
);

export interface LidarrAlbum {
  readonly foreignAlbumId: string;
  readonly title: string;
  readonly artist: string;
  readonly foreignArtistId: string;
  readonly albumType: string;
  readonly year: number | null;
  readonly releaseDate: string | null;
  readonly durationMs: number;
  readonly monitored: boolean;
  readonly trackCount: number;
  readonly trackFileCount: number;
  readonly albumId: number | null;
}

export interface LidarrAlbumState {
  readonly trackCount: number;
  readonly trackFileCount: number;
  readonly albumId: number | null;
}

export const lidarrConfigured = (config: ServerConfigShape): boolean =>
  config.lidarrUrl.length > 0 && config.lidarrApiKey.length > 0;

const unreachable = () =>
  httpError({ status: 503, code: "provider_unavailable", detail: "Lidarr is unreachable" });

const decodeJsonPayload = (text: string) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(text).pipe(
    Effect.mapError(unreachable),
  );

const call = (input: {
  readonly config: ServerConfigShape;
  readonly path: string;
  readonly init?: RequestInit;
}) =>
  Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        fetch(`${input.config.lidarrUrl}${input.path}`, {
          ...input.init,
          redirect: "error",
          headers: {
            "X-Api-Key": input.config.lidarrApiKey,
            accept: "application/json",
            "content-type": "application/json",
          },
          signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        }),
      catch: unreachable,
    });
    if (!response.ok) {
      yield* Effect.promise(
        () => response.body?.cancel().catch(() => undefined) ?? Promise.resolve(),
      );
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: `Lidarr returned HTTP ${response.status}`,
        }),
      );
    }
    const text = yield* Effect.tryPromise({
      try: () => readBoundedText({ response, maxBytes: MAX_RESPONSE_BYTES }),
      catch: unreachable,
    });
    if (text === null) return yield* Effect.fail(unreachable());
    return yield* decodeJsonPayload(text);
  });

const invalidPayload = () =>
  httpError({
    status: 503,
    code: "provider_unavailable",
    detail: "Lidarr returned an invalid payload",
  });

const decodeAlbums = (payload: unknown) =>
  Schema.decodeUnknownEffect(AlbumList)(payload).pipe(Effect.mapError(invalidPayload));

const decodeArtists = (payload: unknown) =>
  Schema.decodeUnknownEffect(ArtistList)(payload).pipe(Effect.mapError(invalidPayload));

const decodeProfiles = (payload: unknown) =>
  Schema.decodeUnknownEffect(ProfileList)(payload).pipe(Effect.mapError(invalidPayload));

const decodeRootFolders = (payload: unknown) =>
  Schema.decodeUnknownEffect(RootFolderList)(payload).pipe(Effect.mapError(invalidPayload));

const decodeAlbumRecord = (payload: unknown) =>
  Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Unknown))(payload).pipe(
    Effect.mapError(invalidPayload),
  );

const PARTIAL_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/u;

const partialDate = (value: string | undefined): string | null => {
  const day = value?.slice(0, 10) ?? "";
  return PARTIAL_DATE.test(day) ? day : null;
};

const toAlbum = (resource: Schema.Schema.Type<typeof AlbumResource>): LidarrAlbum | null => {
  const foreignAlbumId = resource.foreignAlbumId;
  const title = resource.title;
  if (foreignAlbumId === undefined || title === undefined) return null;
  const artist = resource.artist?.artistName ?? resource.artist?.foreignArtistId ?? "";
  const foreignArtistId = resource.foreignArtistId ?? resource.artist?.foreignArtistId ?? "";
  const year =
    resource.releaseDate === undefined ? null : Number(resource.releaseDate.slice(0, 4)) || null;
  return {
    foreignAlbumId,
    title,
    artist,
    foreignArtistId,
    albumType: resource.albumType ?? "album",
    year,
    releaseDate: partialDate(resource.releaseDate),
    durationMs: Math.round(resource.duration ?? 0),
    monitored: resource.monitored === true,
    trackCount: resource.statistics?.trackCount ?? 0,
    trackFileCount: resource.statistics?.trackFileCount ?? 0,
    albumId: resource.id === undefined || resource.id <= 0 ? null : resource.id,
  };
};

const lookup = (config: ServerConfigShape, term: string) =>
  Effect.gen(function* () {
    const payload = yield* call({
      config,
      path: `/api/v1/album/lookup?term=${encodeURIComponent(term)}`,
    });
    const resources = yield* decodeAlbums(payload);
    return resources.flatMap((resource): ReadonlyArray<LidarrAlbum> => {
      const album = toAlbum(resource);
      return album === null ? [] : [album];
    });
  });

export const searchAlbums = (input: {
  readonly config: ServerConfigShape;
  readonly query: string;
  readonly limit: number;
}) =>
  Effect.gen(function* () {
    if (!lidarrConfigured(input.config)) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: "lidarr is not configured",
        }),
      );
    }
    const albums = yield* lookup(input.config, input.query);
    return albums.slice(0, input.limit);
  });

export const discoverWithLidarr = (input: {
  readonly config: ServerConfigShape;
  readonly query: string;
  readonly limit: number;
}) =>
  Effect.gen(function* () {
    const albums = yield* searchAlbums(input);
    return albums.map((album): DiscoverResult => ({
      provider: "lidarr",
      providerId: album.foreignAlbumId,
      title: album.title,
      artist: album.artist,
      album: album.title,
      durationMs: album.durationMs,
      isrc: null,
      year: album.year,
      coverUrl: null,
      qualityHint: album.albumType,
    }));
  });

export const findAlbum = (input: {
  readonly config: ServerConfigShape;
  readonly foreignAlbumId: string;
}) =>
  Effect.gen(function* () {
    if (!lidarrConfigured(input.config)) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: "lidarr is not configured",
        }),
      );
    }
    const albums = yield* lookup(input.config, `mbid:${input.foreignAlbumId}`);
    const album = albums.find((candidate) => candidate.foreignAlbumId === input.foreignAlbumId);
    if (album === undefined) {
      return yield* Effect.fail(
        httpError({ status: 404, code: "not_found", detail: "Unknown Lidarr album" }),
      );
    }
    return album;
  });

export const albumState = (input: {
  readonly config: ServerConfigShape;
  readonly foreignAlbumId: string;
}) =>
  Effect.gen(function* () {
    const payload = yield* call({
      config: input.config,
      path: `/api/v1/album?foreignAlbumId=${encodeURIComponent(input.foreignAlbumId)}`,
    });
    const album = (yield* decodeAlbums(payload))
      .flatMap((resource) => {
        const parsed = toAlbum(resource);
        return parsed === null ? [] : [parsed];
      })
      .find((candidate) => candidate.foreignAlbumId === input.foreignAlbumId);
    return {
      trackCount: album?.trackCount ?? 0,
      trackFileCount: album?.trackFileCount ?? 0,
      albumId: album?.albumId ?? null,
    } satisfies LidarrAlbumState;
  });

const QueueItemList = Schema.Array(
  Schema.Struct({
    status: Schema.optional(Schema.String),
    trackedDownloadState: Schema.optional(Schema.String),
    errorMessage: Schema.optional(Schema.NullOr(Schema.String)),
    statusMessages: Schema.optional(
      Schema.Array(
        Schema.Struct({
          title: Schema.optional(Schema.String),
          messages: Schema.optional(Schema.Array(Schema.String)),
        }),
      ),
    ),
  }),
);

const failedQueueStates = new Set(["importFailed", "failed"]);

export const albumImportFailure = Effect.fn("Lidarr.albumImportFailure")(function* (input: {
  readonly config: ServerConfigShape;
  readonly albumId: number;
}) {
  const payload = yield* call({
    config: input.config,
    path: `/api/v1/queue/details?albumIds=${input.albumId}`,
  });
  const items = yield* Schema.decodeUnknownEffect(QueueItemList)(payload).pipe(
    Effect.mapError(invalidPayload),
  );
  const failed = items.find(
    (item) => item.status === "failed" || failedQueueStates.has(item.trackedDownloadState ?? ""),
  );
  if (failed === undefined) return null;
  const reasons = (failed.statusMessages ?? []).flatMap((entry) => entry.messages ?? []);
  if (reasons.length > 0) return reasons.join("; ");
  return failed.errorMessage ?? "Lidarr could not import the album";
});

const firstPositive = (values: ReadonlyArray<number>): number | null =>
  values.find((value) => value > 0) ?? null;

const resolveQualityProfile = (config: ServerConfigShape) =>
  Effect.gen(function* () {
    if (config.lidarrQualityProfileId > 0) return config.lidarrQualityProfileId;
    const payload = yield* call({ config, path: "/api/v1/qualityprofile" });
    const profiles = yield* decodeProfiles(payload);
    const id = firstPositive(
      profiles.flatMap((profile) => (profile.id === undefined ? [] : [profile.id])),
    );
    if (id === null) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: "Lidarr has no quality profile",
        }),
      );
    }
    return id;
  });

const resolveMetadataProfile = (config: ServerConfigShape) =>
  Effect.gen(function* () {
    if (config.lidarrMetadataProfileId > 0) return config.lidarrMetadataProfileId;
    const payload = yield* call({ config, path: "/api/v1/metadataprofile" });
    const profiles = yield* decodeProfiles(payload);
    const id = firstPositive(
      profiles.flatMap((profile) => (profile.id === undefined ? [] : [profile.id])),
    );
    if (id === null) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: "Lidarr has no metadata profile",
        }),
      );
    }
    return id;
  });

const resolveRootFolder = (config: ServerConfigShape) =>
  Effect.gen(function* () {
    if (config.lidarrRootFolder.length > 0) return config.lidarrRootFolder;
    const payload = yield* call({ config, path: "/api/v1/rootfolder" });
    const folders = yield* decodeRootFolders(payload);
    const path = folders.flatMap((folder) => (folder.path === undefined ? [] : [folder.path]))[0];
    if (path === undefined) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: "Lidarr has no root folder",
        }),
      );
    }
    return path;
  });

const urlWithoutCredentials = (raw: string): string | null => {
  if (!URL.canParse(raw)) return null;
  const parsed = new URL(raw);
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
};

const SystemStatus = Schema.Struct({ version: Schema.optional(Schema.String) });

export interface LidarrProfileOption {
  readonly id: number;
  readonly name: string;
}

const EMPTY_PROFILES: ReadonlyArray<LidarrProfileOption> = [];

const listLidarrProfiles = (input: {
  readonly config: ServerConfigShape;
  readonly path: "/api/v1/qualityprofile" | "/api/v1/metadataprofile";
}) =>
  call({ config: input.config, path: input.path }).pipe(
    Effect.flatMap(decodeProfiles),
    Effect.map((profiles): ReadonlyArray<LidarrProfileOption> =>
      profiles.flatMap((profile) =>
        profile.id !== undefined &&
        profile.id > 0 &&
        profile.name !== undefined &&
        profile.name.trim().length > 0
          ? [{ id: profile.id, name: profile.name.trim() }]
          : [],
      ),
    ),
    Effect.catchTag("HttpError", () => Effect.succeed(EMPTY_PROFILES)),
  );

export const lidarrStatus = Effect.fn("Lidarr.status")(function* (config: ServerConfigShape) {
  if (!lidarrConfigured(config)) {
    return {
      state: "unconfigured",
      url: urlWithoutCredentials(config.lidarrUrl),
      version: null,
      rootFolder: null,
      detail: null,
      qualityProfileId: config.lidarrQualityProfileId,
      metadataProfileId: config.lidarrMetadataProfileId,
      qualityProfiles: EMPTY_PROFILES,
      metadataProfiles: EMPTY_PROFILES,
    } as const;
  }
  const probe = Effect.gen(function* () {
    const payload = yield* call({ config, path: "/api/v1/system/status" });
    const system = yield* Schema.decodeUnknownEffect(SystemStatus)(payload).pipe(
      Effect.mapError(invalidPayload),
    );
    const [rootFolder, qualityProfiles, metadataProfiles] = yield* Effect.all(
      [
        resolveRootFolder(config),
        listLidarrProfiles({ config, path: "/api/v1/qualityprofile" }),
        listLidarrProfiles({ config, path: "/api/v1/metadataprofile" }),
      ],
      { concurrency: "unbounded" },
    );
    return {
      state: "ok",
      url: urlWithoutCredentials(config.lidarrUrl),
      version: system.version ?? null,
      rootFolder,
      detail: null,
      qualityProfileId: config.lidarrQualityProfileId,
      metadataProfileId: config.lidarrMetadataProfileId,
      qualityProfiles,
      metadataProfiles,
    } as const;
  });
  return yield* probe.pipe(
    Effect.catchTag("HttpError", (error) =>
      Effect.succeed({
        state: "unreachable",
        url: urlWithoutCredentials(config.lidarrUrl),
        version: null,
        rootFolder: null,
        detail: error.detail,
        qualityProfileId: config.lidarrQualityProfileId,
        metadataProfileId: config.lidarrMetadataProfileId,
        qualityProfiles: EMPTY_PROFILES,
        metadataProfiles: EMPTY_PROFILES,
      } as const),
    ),
  );
});

export type LidarrArtist = Schema.Schema.Type<typeof ArtistResource>;

export const listLidarrArtists = (config: ServerConfigShape) =>
  Effect.gen(function* () {
    const payload = yield* call({ config, path: "/api/v1/artist" });
    return yield* decodeArtists(payload);
  });

const matchesLidarrArtist = (
  resource: LidarrArtist,
  artist: { readonly mbid: string | null; readonly name: string },
): boolean => {
  if (artist.mbid !== null) return resource.foreignArtistId === artist.mbid;
  return (
    resource.artistName !== undefined &&
    comparableName(resource.artistName) === comparableName(artist.name)
  );
};

export type LidarrArtistMatch =
  | { readonly _tag: "none" }
  | { readonly _tag: "ambiguous" }
  | { readonly _tag: "unique"; readonly foreignArtistId: string; readonly artistName: string };

export const resolveLidarrArtist = (
  resources: ReadonlyArray<LidarrArtist>,
  artist: { readonly mbid: string | null; readonly name: string },
): LidarrArtistMatch => {
  const candidates = new Map<string, string>();
  for (const resource of resources) {
    if (resource.foreignArtistId === undefined || !matchesLidarrArtist(resource, artist)) continue;
    candidates.set(resource.foreignArtistId, resource.artistName ?? artist.name);
  }
  if (candidates.size > 1) return { _tag: "ambiguous" };
  const match = [...candidates][0];
  if (match === undefined) return { _tag: "none" };
  return { _tag: "unique", foreignArtistId: match[0], artistName: match[1] };
};

const artistPlacement = (config: ServerConfigShape) =>
  Effect.gen(function* () {
    return {
      qualityProfileId: yield* resolveQualityProfile(config),
      metadataProfileId: yield* resolveMetadataProfile(config),
      rootFolderPath: yield* resolveRootFolder(config),
      monitored: true,
      monitorNewItems: "none",
    };
  });

const postArtist = (input: {
  readonly config: ServerConfigShape;
  readonly foreignArtistId: string;
  readonly artistName: string;
}) =>
  Effect.gen(function* () {
    const placement = yield* artistPlacement(input.config);
    return yield* call({
      config: input.config,
      path: "/api/v1/artist",
      init: {
        method: "POST",
        body: JSON.stringify({
          foreignArtistId: input.foreignArtistId,
          artistName: input.artistName,
          ...placement,
          addOptions: { monitor: "unknown", albumsToMonitor: [], searchForMissingAlbums: false },
        }),
      },
    });
  });

const AlbumRecordList = Schema.Array(Schema.Record(Schema.String, Schema.Unknown));
const AlbumWithArtist = Schema.Struct({
  foreignAlbumId: Schema.String,
  artist: Schema.Record(Schema.String, Schema.Unknown),
});
const AddedAlbum = Schema.Struct({ id: Schema.Number });

const addAlbum = (input: { readonly config: ServerConfigShape; readonly foreignAlbumId: string }) =>
  Effect.gen(function* () {
    const payload = yield* call({
      config: input.config,
      path: `/api/v1/album/lookup?term=${encodeURIComponent(`mbid:${input.foreignAlbumId}`)}`,
    });
    const records = yield* Schema.decodeUnknownEffect(AlbumRecordList)(payload).pipe(
      Effect.mapError(invalidPayload),
    );
    const record = records.find((candidate) => candidate.foreignAlbumId === input.foreignAlbumId);
    const album = yield* Schema.decodeUnknownEffect(AlbumWithArtist)(record).pipe(
      Effect.mapError(invalidPayload),
    );
    const placement = yield* artistPlacement(input.config);
    const added = yield* call({
      config: input.config,
      path: "/api/v1/album",
      init: {
        method: "POST",
        body: JSON.stringify({
          ...record,
          monitored: true,
          addOptions: { searchForNewAlbum: false },
          artist: {
            ...album.artist,
            ...placement,
            addOptions: {
              monitor: "existing",
              albumsToMonitor: [album.foreignAlbumId],
              searchForMissingAlbums: false,
            },
          },
        }),
      },
    });
    const created = yield* Schema.decodeUnknownEffect(AddedAlbum)(added).pipe(
      Effect.mapError(invalidPayload),
    );
    return created.id;
  });

export const trackLidarrArtist = Effect.fn("Lidarr.trackArtist")(function* (input: {
  readonly config: ServerConfigShape;
  readonly mbid: string | null;
  readonly name: string;
}) {
  const inLibrary = resolveLidarrArtist(yield* listLidarrArtists(input.config), input);
  if (inLibrary._tag === "ambiguous") return "ambiguous" as const;
  if (inLibrary._tag === "unique") return "tracked" as const;
  const term = input.mbid === null ? input.name : `lidarr:${input.mbid}`;
  const payload = yield* call({
    config: input.config,
    path: `/api/v1/artist/lookup?term=${encodeURIComponent(term)}`,
  });
  const match = resolveLidarrArtist(yield* decodeArtists(payload), input);
  if (match._tag === "ambiguous") return "ambiguous" as const;
  if (match._tag === "none") return "not_found" as const;
  yield* postArtist({
    config: input.config,
    foreignArtistId: match.foreignArtistId,
    artistName: match.artistName,
  });
  return "tracked" as const;
});

export const listCalendarAlbums = Effect.fn("Lidarr.calendar")(function* (input: {
  readonly config: ServerConfigShape;
  readonly start: string;
  readonly end: string;
}) {
  const query = new URLSearchParams({
    start: input.start,
    end: input.end,
    unmonitored: "true",
    includeArtist: "true",
  });
  const payload = yield* call({
    config: input.config,
    path: `/api/v1/calendar?${query.toString()}`,
  });
  const resources = yield* decodeAlbums(payload);
  return resources.flatMap((resource): ReadonlyArray<LidarrAlbum> => {
    const album = toAlbum(resource);
    return album === null ? [] : [album];
  });
});

const albumFromArtist = (input: {
  readonly config: ServerConfigShape;
  readonly artistId: number;
  readonly foreignAlbumId: string;
}) =>
  Effect.gen(function* () {
    const payload = yield* call({
      config: input.config,
      path: `/api/v1/album?artistId=${input.artistId}`,
    });
    const albums = yield* decodeAlbums(payload);
    const album = albums.flatMap((resource) => {
      const parsed = toAlbum(resource);
      return parsed === null ? [] : [parsed];
    });
    return Option.fromUndefinedOr(
      album.find((candidate) => candidate.foreignAlbumId === input.foreignAlbumId),
    );
  });

const searchCommand = (input: { readonly config: ServerConfigShape; readonly albumId: number }) =>
  call({
    config: input.config,
    path: "/api/v1/command",
    init: {
      method: "POST",
      body: JSON.stringify({ name: "AlbumSearch", albumIds: [input.albumId] }),
    },
  });

const monitorAlbum = (input: { readonly config: ServerConfigShape; readonly albumId: number }) =>
  Effect.gen(function* () {
    const payload = yield* call({ config: input.config, path: `/api/v1/album/${input.albumId}` });
    const resource = yield* decodeAlbumRecord(payload);
    yield* call({
      config: input.config,
      path: `/api/v1/album/${input.albumId}`,
      init: {
        method: "PUT",
        body: JSON.stringify({ ...resource, monitored: true }),
      },
    });
  });

export const startAlbumAcquisition = (input: {
  readonly config: ServerConfigShape;
  readonly foreignAlbumId: string;
}) =>
  Effect.gen(function* () {
    const album = yield* findAlbum(input);
    const artists = yield* listLidarrArtists(input.config);
    const artist = artists.find((candidate) => candidate.foreignArtistId === album.foreignArtistId);
    if (artist === undefined) {
      const albumId = yield* addAlbum(input);
      yield* searchCommand({ config: input.config, albumId });
      return albumId;
    }
    if (artist.id === undefined || artist.id <= 0) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: "Lidarr artist is invalid",
        }),
      );
    }
    const existing = yield* albumFromArtist({
      config: input.config,
      artistId: artist.id,
      foreignAlbumId: input.foreignAlbumId,
    });
    if (Option.isNone(existing)) {
      return yield* Effect.fail(
        httpError({
          status: 503,
          code: "provider_unavailable",
          detail: "Lidarr artist is missing the album",
        }),
      );
    }
    if (existing.value.albumId === null) {
      return yield* Effect.fail(
        httpError({ status: 503, code: "provider_unavailable", detail: "Lidarr album is invalid" }),
      );
    }
    if (!existing.value.monitored) {
      yield* monitorAlbum({ config: input.config, albumId: existing.value.albumId });
    }
    yield* searchCommand({ config: input.config, albumId: existing.value.albumId });
    return existing.value.albumId;
  });
