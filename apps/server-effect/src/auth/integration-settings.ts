import { Effect } from "effect";
import { lidarrStatus } from "../acquisition/lidarr.ts";
import { PolicyRequired } from "./access.ts";
import { normalizePeerUrl } from "../federation/peer-url.ts";
import { httpError } from "../http/problem.ts";
import * as settings from "../repositories/server-settings.ts";
import { decryptSecret, encryptSecret } from "../scrobble/crypto.ts";
import { ServerConfig, type ServerConfigShape } from "./server-config.ts";

const LIDARR_KEYS = ["lidarr_url", "lidarr_api_key_enc", "lidarr_root_folder"];
const LASTFM_KEYS = ["lastfm_api_key_enc", "lastfm_shared_secret_enc"];

const isSet = (value: string | undefined): value is string =>
  value !== undefined && value.length > 0;

const lidarrPinned = (config: ServerConfigShape): boolean => config.lidarrUrl.length > 0;

const lastfmPinned = (config: ServerConfigShape): boolean =>
  isSet(config.lastfmApiKey) || isSet(config.lastfmSharedSecret);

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
  const lidarr = lidarrPinned(config)
    ? {}
    : {
        lidarrUrl: stored.get("lidarr_url") ?? "",
        lidarrApiKey: decryptStored({ config, value: stored.get("lidarr_api_key_enc") }) ?? "",
        lidarrRootFolder: stored.get("lidarr_root_folder") ?? config.lidarrRootFolder,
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
  return { ...config, ...lidarr, ...lastfm };
};

export const withStoredIntegrations = Effect.fn("Integrations.withStored")(function* (
  config: ServerConfigShape,
) {
  const stored = yield* settings.readSettings([...LIDARR_KEYS, ...LASTFM_KEYS]);
  return mergeStored({ config, stored });
});

export const integrationConfig = Effect.fn("Integrations.config")(function* () {
  return yield* withStoredIntegrations(yield* ServerConfig);
});

export const integrationsStatus = Effect.fn("Integrations.status")(function* () {
  const config = yield* ServerConfig;
  const effective = yield* withStoredIntegrations(config);
  return {
    lidarr: { ...(yield* lidarrStatus(effective)), pinned: lidarrPinned(config) },
    lastfm: {
      configured: isSet(effective.lastfmApiKey) && isSet(effective.lastfmSharedSecret),
      pinned: lastfmPinned(config),
    },
  };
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

const normalizeLidarrUrl = (raw: string) => {
  const normalized = normalizePeerUrl(raw.trim());
  if (normalized === null) {
    return Effect.fail(invalidField("Lidarr URL must be a valid local http or https URL"));
  }
  return Effect.succeed(normalized);
};

export const saveLidarrSettings = Effect.fn("Integrations.saveLidarr")(function* (input: {
  readonly url: string;
  readonly apiKey?: string | undefined;
  readonly rootFolder?: string | undefined;
}) {
  yield* PolicyRequired;
  const config = yield* ServerConfig;
  yield* rejectPinned(lidarrPinned(config));
  const current = yield* withStoredIntegrations(config);
  const url = yield* normalizeLidarrUrl(input.url);
  const apiKey = input.apiKey?.trim() || current.lidarrApiKey;
  if (apiKey.length === 0) return yield* invalidField("Lidarr API key is required");
  const rootFolder = input.rootFolder?.trim() ?? "";
  const candidate = {
    ...config,
    lidarrUrl: url,
    lidarrApiKey: apiKey,
    lidarrRootFolder: rootFolder.length > 0 ? rootFolder : config.lidarrRootFolder,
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
    ],
  });
  return {
    lidarr: { ...probe, pinned: false },
    lastfm: {
      configured: isSet(current.lastfmApiKey) && isSet(current.lastfmSharedSecret),
      pinned: lastfmPinned(config),
    },
  };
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
