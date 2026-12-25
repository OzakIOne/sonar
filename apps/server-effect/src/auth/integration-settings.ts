import { Effect } from "effect";
import { lidarrStatus } from "../acquisition/lidarr.ts";
import { PolicyRequired } from "./access.ts";
import { normalizePeerUrl } from "../federation/peer-url.ts";
import { httpError } from "../http/problem.ts";
import * as settings from "../repositories/server-settings.ts";
import { decryptSecret, encryptSecret } from "../scrobble/crypto.ts";
import { ServerConfig, type ServerConfigShape } from "./server-config.ts";

const LIDARR_KEYS = [
  "lidarr_url",
  "lidarr_api_key_enc",
  "lidarr_root_folder",
  "lidarr_quality_profile_id",
  "lidarr_metadata_profile_id",
];
const LASTFM_KEYS = ["lastfm_api_key_enc", "lastfm_shared_secret_enc"];
const DISCOGS_KEYS = ["discogs_token_enc"];
const SEARCH_KEYS = ["search_providers", "musicbrainz_contact"];
const LISTENBRAINZ_KEYS = [
  "listenbrainz_api_url",
  "listenbrainz_labs_url",
  "recommendations_offline",
];
const LYRICS_KEYS = ["lyrics_offline"];
const ALL_KEYS = [
  ...LIDARR_KEYS,
  ...LASTFM_KEYS,
  ...DISCOGS_KEYS,
  ...SEARCH_KEYS,
  ...LISTENBRAINZ_KEYS,
  ...LYRICS_KEYS,
];

type SearchProviderName = "deezer" | "musicbrainz" | "discogs";
const KNOWN_SEARCH_PROVIDERS: ReadonlyArray<SearchProviderName> = [
  "deezer",
  "musicbrainz",
  "discogs",
];

const isSet = (value: string | undefined): value is string =>
  value !== undefined && value.length > 0;

const lidarrPinned = (config: ServerConfigShape): boolean => config.lidarrUrl.length > 0;

const lastfmPinned = (config: ServerConfigShape): boolean =>
  isSet(config.lastfmApiKey) || isSet(config.lastfmSharedSecret);

const discogsPinned = (config: ServerConfigShape): boolean => isSet(config.discogsToken);

const parseNonNegativeInt = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

const parseKnownProviders = (raw: ReadonlyArray<string>): ReadonlyArray<SearchProviderName> =>
  KNOWN_SEARCH_PROVIDERS.filter((provider) => raw.includes(provider));

const parseStoredProviders = (
  raw: string | undefined,
  fallback: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (raw === undefined) return fallback;
  const entries = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return parseKnownProviders(entries);
};

const parseStoredFlag = (raw: string | undefined, fallback: boolean): boolean => {
  if (raw === "1") return true;
  if (raw === "0") return false;
  return fallback;
};

const decryptStored = (input: {
  readonly config: ServerConfigShape;
  readonly value: string | undefined;
}): string | undefined => {
  if (input.value === undefined) return undefined;
  return decryptSecret(input.config.secret, input.value) ?? undefined;
};

const mergeStored = (input: {
  readonly config: ServerConfigShape;
  readonly stored: ReadonlyMap<string, string>;
}): ServerConfigShape => {
  const { config, stored } = input;
  const lidarrProfiles = config.pinnedIntegrations.lidarrProfiles
    ? {}
    : {
        lidarrQualityProfileId: parseNonNegativeInt(
          stored.get("lidarr_quality_profile_id"),
          config.lidarrQualityProfileId,
        ),
        lidarrMetadataProfileId: parseNonNegativeInt(
          stored.get("lidarr_metadata_profile_id"),
          config.lidarrMetadataProfileId,
        ),
      };
  const lidarr = lidarrPinned(config)
    ? {}
    : {
        lidarrUrl: stored.get("lidarr_url") ?? "",
        lidarrApiKey: decryptStored({ config, value: stored.get("lidarr_api_key_enc") }) ?? "",
        lidarrRootFolder: stored.get("lidarr_root_folder") ?? config.lidarrRootFolder,
        ...lidarrProfiles,
      };
  const lastfm = lastfmPinned(config)
    ? {}
    : {
        lastfmApiKey: decryptStored({ config, value: stored.get("lastfm_api_key_enc") }),
        lastfmSharedSecret: decryptStored({
          config,
          value: stored.get("lastfm_shared_secret_enc"),
        }),
      };
  const discogs = discogsPinned(config)
    ? {}
    : {
        discogsToken: decryptStored({ config, value: stored.get("discogs_token_enc") }),
      };
  const effectiveDiscogsToken = discogs.discogsToken ?? config.discogsToken;
  const defaultSearchProviders =
    isSet(effectiveDiscogsToken) && !config.searchProviders.includes("discogs")
      ? [...config.searchProviders, "discogs"]
      : config.searchProviders;
  const search = config.pinnedIntegrations.search
    ? {}
    : {
        searchProviders: parseStoredProviders(
          stored.get("search_providers"),
          defaultSearchProviders,
        ),
        musicbrainzContact: stored.get("musicbrainz_contact") ?? config.musicbrainzContact,
      };
  const listenbrainz = config.pinnedIntegrations.listenbrainz
    ? {}
    : {
        listenbrainzApiUrl: (
          stored.get("listenbrainz_api_url") ?? config.listenbrainzApiUrl
        ).replace(/\/+$/, ""),
        listenbrainzLabsUrl: (
          stored.get("listenbrainz_labs_url") ?? config.listenbrainzLabsUrl
        ).replace(/\/+$/, ""),
        recommendationsOffline: parseStoredFlag(
          stored.get("recommendations_offline"),
          config.recommendationsOffline,
        ),
      };
  const lyrics = config.pinnedIntegrations.lyrics
    ? {}
    : {
        lyricsOffline: parseStoredFlag(stored.get("lyrics_offline"), config.lyricsOffline),
      };
  return { ...config, ...lidarr, ...lastfm, ...discogs, ...search, ...listenbrainz, ...lyrics };
};

export const withStoredIntegrations = Effect.fn("Integrations.withStored")(function* (
  config: ServerConfigShape,
) {
  const stored = yield* settings.readSettings(ALL_KEYS);
  return mergeStored({ config, stored });
});

export const integrationConfig = Effect.fn("Integrations.config")(function* () {
  return yield* withStoredIntegrations(yield* ServerConfig);
});

const stripUrlCredentials = (raw: string): string => {
  if (!URL.canParse(raw)) return raw;
  const parsed = new URL(raw);
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "");
};

const statusFrom = (input: {
  readonly config: ServerConfigShape;
  readonly effective: ServerConfigShape;
  readonly lidarr: Effect.Success<ReturnType<typeof lidarrStatus>>;
}) => ({
  lidarr: {
    ...input.lidarr,
    pinned: lidarrPinned(input.config),
    profilesPinned: input.config.pinnedIntegrations.lidarrProfiles,
  },
  lastfm: {
    configured: isSet(input.effective.lastfmApiKey) && isSet(input.effective.lastfmSharedSecret),
    pinned: lastfmPinned(input.config),
  },
  discogs: {
    configured: isSet(input.effective.discogsToken),
    pinned: discogsPinned(input.config),
  },
  search: {
    providers: [...parseKnownProviders(input.effective.searchProviders)],
    musicbrainzContact: input.effective.musicbrainzContact,
    pinned: input.config.pinnedIntegrations.search,
  },
  listenbrainz: {
    apiUrl: stripUrlCredentials(input.effective.listenbrainzApiUrl),
    labsUrl: stripUrlCredentials(input.effective.listenbrainzLabsUrl),
    recommendationsEnabled: !input.effective.recommendationsOffline,
    pinned: input.config.pinnedIntegrations.listenbrainz,
  },
  lyrics: {
    online: !input.effective.lyricsOffline,
    pinned: input.config.pinnedIntegrations.lyrics,
  },
});

export const integrationsStatus = Effect.fn("Integrations.status")(function* () {
  const config = yield* ServerConfig;
  const effective = yield* withStoredIntegrations(config);
  const lidarr = yield* lidarrStatus(effective);
  return statusFrom({ config, effective, lidarr });
});

const rejectPinned = (pinned: boolean) =>
  pinned
    ? Effect.fail(
        httpError({
          status: 409,
          code: "integration_pinned",
          detail: "This service is set by the server environment",
        }),
      )
    : Effect.void;

const invalidField = (detail: string) => httpError({ status: 422, code: "invalid_body", detail });

const normalizeServiceUrl = (raw: string, label: string) => {
  const normalized = normalizePeerUrl(raw.trim());
  if (normalized === null) {
    return Effect.fail(invalidField(`${label} URL must be a valid local http or https URL`));
  }
  return Effect.succeed(normalized);
};

export const saveLidarrSettings = Effect.fn("Integrations.saveLidarr")(function* (input: {
  readonly url: string;
  readonly apiKey?: string | undefined;
  readonly rootFolder?: string | undefined;
  readonly qualityProfileId?: number | undefined;
  readonly metadataProfileId?: number | undefined;
}) {
  yield* PolicyRequired;
  const config = yield* ServerConfig;
  yield* rejectPinned(lidarrPinned(config));
  const current = yield* withStoredIntegrations(config);
  const url = yield* normalizeServiceUrl(input.url, "Lidarr");
  const apiKey = input.apiKey?.trim() || current.lidarrApiKey;
  if (apiKey.length === 0) return yield* invalidField("Lidarr API key is required");
  const rootFolder = input.rootFolder?.trim() ?? "";
  const qualityProfileId = config.pinnedIntegrations.lidarrProfiles
    ? config.lidarrQualityProfileId
    : (input.qualityProfileId ?? current.lidarrQualityProfileId);
  const metadataProfileId = config.pinnedIntegrations.lidarrProfiles
    ? config.lidarrMetadataProfileId
    : (input.metadataProfileId ?? current.lidarrMetadataProfileId);
  const candidate = {
    ...current,
    lidarrUrl: url,
    lidarrApiKey: apiKey,
    lidarrRootFolder: rootFolder.length > 0 ? rootFolder : config.lidarrRootFolder,
    lidarrQualityProfileId: qualityProfileId,
    lidarrMetadataProfileId: metadataProfileId,
  };
  const probe = yield* lidarrStatus(candidate);
  if (probe.state !== "ok") {
    return yield* httpError({
      status: 422,
      code: "lidarr_unreachable",
      detail: probe.detail ?? "Lidarr is unreachable",
    });
  }
  yield* settings.replaceSettings({
    keys: LIDARR_KEYS,
    entries: [
      { key: "lidarr_url", value: url },
      { key: "lidarr_api_key_enc", value: encryptSecret(config.secret, apiKey) },
      ...(rootFolder.length > 0 ? [{ key: "lidarr_root_folder", value: rootFolder }] : []),
      ...(!config.pinnedIntegrations.lidarrProfiles && qualityProfileId > 0
        ? [{ key: "lidarr_quality_profile_id", value: String(qualityProfileId) }]
        : []),
      ...(!config.pinnedIntegrations.lidarrProfiles && metadataProfileId > 0
        ? [{ key: "lidarr_metadata_profile_id", value: String(metadataProfileId) }]
        : []),
    ],
  });
  return statusFrom({ config, effective: candidate, lidarr: probe });
});

export const clearLidarrSettings = Effect.fn("Integrations.clearLidarr")(function* () {
  yield* PolicyRequired;
  yield* rejectPinned(lidarrPinned(yield* ServerConfig));
  yield* settings.replaceSettings({ keys: LIDARR_KEYS, entries: [] });
  return yield* integrationsStatus();
});

export const saveLastfmSettings = Effect.fn("Integrations.saveLastfm")(function* (input: {
  readonly apiKey: string;
  readonly sharedSecret: string;
}) {
  yield* PolicyRequired;
  const config = yield* ServerConfig;
  yield* rejectPinned(lastfmPinned(config));
  const apiKey = input.apiKey.trim();
  const sharedSecret = input.sharedSecret.trim();
  if (apiKey.length === 0 || sharedSecret.length === 0) {
    return yield* invalidField("Last.fm API key and shared secret are required");
  }
  yield* settings.replaceSettings({
    keys: LASTFM_KEYS,
    entries: [
      { key: "lastfm_api_key_enc", value: encryptSecret(config.secret, apiKey) },
      { key: "lastfm_shared_secret_enc", value: encryptSecret(config.secret, sharedSecret) },
    ],
  });
  return yield* integrationsStatus();
});

export const clearLastfmSettings = Effect.fn("Integrations.clearLastfm")(function* () {
  yield* PolicyRequired;
  yield* rejectPinned(lastfmPinned(yield* ServerConfig));
  yield* settings.replaceSettings({ keys: LASTFM_KEYS, entries: [] });
  return yield* integrationsStatus();
});

export const saveDiscogsSettings = Effect.fn("Integrations.saveDiscogs")(function* (input: {
  readonly token: string;
}) {
  yield* PolicyRequired;
  const config = yield* ServerConfig;
  yield* rejectPinned(discogsPinned(config));
  const token = input.token.trim();
  if (token.length === 0) {
    return yield* invalidField("Discogs token is required");
  }
  if (/[^\x20-\x7e]/.test(token)) {
    return yield* invalidField("Discogs token must use printable ASCII characters only");
  }
  yield* settings.replaceSettings({
    keys: DISCOGS_KEYS,
    entries: [{ key: "discogs_token_enc", value: encryptSecret(config.secret, token) }],
  });
  return yield* integrationsStatus();
});

export const clearDiscogsSettings = Effect.fn("Integrations.clearDiscogs")(function* () {
  yield* PolicyRequired;
  yield* rejectPinned(discogsPinned(yield* ServerConfig));
  yield* settings.replaceSettings({ keys: DISCOGS_KEYS, entries: [] });
  return yield* integrationsStatus();
});

export const saveSearchSettings = Effect.fn("Integrations.saveSearch")(function* (input: {
  readonly providers: ReadonlyArray<SearchProviderName>;
  readonly musicbrainzContact?: string | undefined;
}) {
  yield* PolicyRequired;
  const config = yield* ServerConfig;
  yield* rejectPinned(config.pinnedIntegrations.search);
  const providers = parseKnownProviders(input.providers);
  const contact = (input.musicbrainzContact ?? "").trim();
  if (/[^\x20-\x7e]/.test(contact)) {
    return yield* invalidField("MusicBrainz contact must use printable ASCII characters only");
  }
  yield* settings.replaceSettings({
    keys: SEARCH_KEYS,
    entries: [
      { key: "search_providers", value: providers.join(",") },
      ...(contact.length > 0 ? [{ key: "musicbrainz_contact", value: contact }] : []),
    ],
  });
  return yield* integrationsStatus();
});

export const clearSearchSettings = Effect.fn("Integrations.clearSearch")(function* () {
  yield* PolicyRequired;
  yield* rejectPinned((yield* ServerConfig).pinnedIntegrations.search);
  yield* settings.replaceSettings({ keys: SEARCH_KEYS, entries: [] });
  return yield* integrationsStatus();
});

export const saveListenbrainzSettings = Effect.fn("Integrations.saveListenbrainz")(
  function* (input: {
    readonly apiUrl: string;
    readonly labsUrl: string;
    readonly recommendationsEnabled: boolean;
  }) {
    yield* PolicyRequired;
    const config = yield* ServerConfig;
    yield* rejectPinned(config.pinnedIntegrations.listenbrainz);
    const apiUrl = (yield* normalizeServiceUrl(input.apiUrl, "ListenBrainz API")).replace(
      /\/+$/,
      "",
    );
    const labsUrl = (yield* normalizeServiceUrl(input.labsUrl, "ListenBrainz Labs")).replace(
      /\/+$/,
      "",
    );
    yield* settings.replaceSettings({
      keys: LISTENBRAINZ_KEYS,
      entries: [
        { key: "listenbrainz_api_url", value: apiUrl },
        { key: "listenbrainz_labs_url", value: labsUrl },
        { key: "recommendations_offline", value: input.recommendationsEnabled ? "0" : "1" },
      ],
    });
    return yield* integrationsStatus();
  },
);

export const clearListenbrainzSettings = Effect.fn("Integrations.clearListenbrainz")(function* () {
  yield* PolicyRequired;
  yield* rejectPinned((yield* ServerConfig).pinnedIntegrations.listenbrainz);
  yield* settings.replaceSettings({ keys: LISTENBRAINZ_KEYS, entries: [] });
  return yield* integrationsStatus();
});

export const saveLyricsSettings = Effect.fn("Integrations.saveLyrics")(function* (input: {
  readonly online: boolean;
}) {
  yield* PolicyRequired;
  const config = yield* ServerConfig;
  yield* rejectPinned(config.pinnedIntegrations.lyrics);
  yield* settings.replaceSettings({
    keys: LYRICS_KEYS,
    entries: [{ key: "lyrics_offline", value: input.online ? "0" : "1" }],
  });
  return yield* integrationsStatus();
});

export const clearLyricsSettings = Effect.fn("Integrations.clearLyrics")(function* () {
  yield* PolicyRequired;
  yield* rejectPinned((yield* ServerConfig).pinnedIntegrations.lyrics);
  yield* settings.replaceSettings({ keys: LYRICS_KEYS, entries: [] });
  return yield* integrationsStatus();
});
