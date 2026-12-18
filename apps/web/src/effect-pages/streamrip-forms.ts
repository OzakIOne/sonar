import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { valueMachine } from "sigil/machine";
import { showToast } from "../lib/toast.ts";
import { sonarKeys } from "./queries.ts";
import { failureDetail } from "./plugin-action.ts";
import {
  BitDepthSchema,
  CodecSchema,
  type CodecValue,
  ConfigResponse,
  CoverSizeSchema,
  DownloadOutcomeSchema,
  DownloadResponseSchema,
  LoginResponse,
  QUALITY_CHOICES,
  type QualityChoice,
  QualitySchema,
  RepairResponse,
  SourceSchema,
  type SourceValue,
  SourcesResponse,
  StreamripConfigSchema,
  callStreamripDecoded,
  CODECS,
  SOURCE_NAMES,
} from "./streamrip-api.ts";

const t = createTranslator("fr");

const sourceLabels: Readonly<Record<SourceValue, MessageKey>> = {
  qobuz: "streamrip.source.qobuz",
  tidal: "streamrip.source.tidal",
  deezer: "streamrip.source.deezer",
  soundcloud: "streamrip.source.soundcloud",
};

const codecLabels: Readonly<Record<CodecValue, MessageKey>> = {
  flac: "streamrip.codec.flac",
  alac: "streamrip.codec.alac",
  opus: "streamrip.codec.opus",
  mp3: "streamrip.codec.mp3",
  vorbis: "streamrip.codec.vorbis",
  aac: "streamrip.codec.aac",
};

export const sourceLabel = (source: SourceValue): string => t(sourceLabels[source]);
const codecLabel = (codec: CodecValue): string => t(codecLabels[codec]);

const qualityLabel = (value: (typeof QUALITY_CHOICES)[number]): string => {
  switch (value) {
    case "":
      return t("streamrip.download.default");
    case "0":
      return t("streamrip.quality.0");
    case "1":
      return t("streamrip.quality.1");
    case "2":
      return t("streamrip.quality.2");
    case "3":
      return t("streamrip.quality.3");
    case "4":
      return t("streamrip.quality.4");
  }
};

const isQualityChoice = (value: string): value is QualityChoice =>
  QUALITY_CHOICES.some((choice) => choice === value);

export const parseQualityChoice = (value: string): number | null =>
  isQualityChoice(value) && value.length > 0
    ? Option.getOrNull(Schema.decodeUnknownOption(QualitySchema)(Number(value)))
    : null;

export const parseSourceChoice = (value: string): SourceValue | null =>
  Option.getOrNull(Schema.decodeUnknownOption(SourceSchema)(value));

export const parseCodecChoice = (value: string): CodecValue | null =>
  Option.getOrNull(Schema.decodeUnknownOption(CodecSchema)(value));

export const outcomeStatusLabel = (status: string): string => {
  if (status === "done") return t("streamrip.download.outcome.done");
  if (status === "skipped") return t("streamrip.download.outcome.skipped");
  if (status === "failed") return t("streamrip.download.outcome.failed");
  return status;
};

const DownloadFormSchema = Schema.Struct({
  urls: Schema.String,
  quality: Schema.String,
  codec: Schema.String,
  source: Schema.String,
  fallbackSource: Schema.String,
});

export const downloadFormMachine = valueMachine({
  name: "streamrip-download-form",
  schema: DownloadFormSchema,
  initial: { urls: "", quality: "", codec: "", source: "", fallbackSource: "" },
  events: {
    UpdatedUrls: { value: Schema.String },
    UpdatedQuality: { value: Schema.String },
    UpdatedCodec: { value: Schema.String },
    UpdatedSource: { value: Schema.String },
    UpdatedFallbackSource: { value: Schema.String },
  },
  on: {
    UpdatedUrls: (state, { value }) => ({ ...state, urls: value }),
    UpdatedQuality: (state, { value }) => ({ ...state, quality: value }),
    UpdatedCodec: (state, { value }) => ({ ...state, codec: value }),
    UpdatedSource: (state, { value }) => ({ ...state, source: value }),
    UpdatedFallbackSource: (state, { value }) => ({ ...state, fallbackSource: value }),
  },
});

const DownloadInputSchema = Schema.Struct({
  urls: Schema.Array(Schema.String),
  quality: Schema.optionalKey(QualitySchema),
  codec: Schema.optionalKey(CodecSchema),
  source: Schema.optionalKey(SourceSchema),
  fallbackSource: Schema.optionalKey(SourceSchema),
});

export const downloadTask = valueMachine({
  name: "streamrip-download",
  schema: Schema.Null,
  initial: null,
  task: {
    input: DownloadInputSchema,
    success: Schema.NullOr(Schema.Array(DownloadOutcomeSchema)),
    error: Schema.Never,
    run: ({ input }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const decoded = yield* callStreamripDecoded({
          schema: DownloadResponseSchema,
          action: "download",
          input,
        });
        const outcomes = "results" in decoded ? decoded.results : [decoded];
        const failed = outcomes.filter((outcome) => outcome.status === "failed").length;
        yield* reactivity.invalidate([sonarKeys("streamrip")]);
        yield* showToast({
          message:
            failed > 0
              ? t("streamrip.download.partial", { failed: String(failed) })
              : t("streamrip.download.done"),
          tone: failed > 0 ? "danger" : "success",
        });
        return [...outcomes];
      }).pipe(
        Effect.catch((error) =>
          showToast({
            message: t("streamrip.download.failed", { detail: failureDetail(error) }),
            tone: "danger",
          }).pipe(Effect.as(null)),
        ),
      ),
  },
});

const ConfigFormSchema = Schema.Struct({
  downloadsFolder: Schema.String,
  defaultQuality: Schema.String,
  conversionEnabled: Schema.Boolean,
  conversionCodec: Schema.String,
  artworkEmbed: Schema.Boolean,
  artworkSave: Schema.Boolean,
  lastfmSource: Schema.String,
  lastfmFallback: Schema.String,
  concurrency: Schema.Boolean,
  maxConnections: Schema.Number,
  requestsPerMinute: Schema.Number,
  lowerQualityIfNotAvailable: Schema.Boolean,
  filtersExtras: Schema.Boolean,
  filtersRepeats: Schema.Boolean,
  filtersNonAlbums: Schema.Boolean,
  filtersFeatures: Schema.Boolean,
  filtersNonStudioAlbums: Schema.Boolean,
  filtersNonRemaster: Schema.Boolean,
});

const configFormInitial = {
  downloadsFolder: "",
  defaultQuality: "2",
  conversionEnabled: false,
  conversionCodec: "alac",
  artworkEmbed: true,
  artworkSave: true,
  lastfmSource: "",
  lastfmFallback: "",
  concurrency: true,
  maxConnections: 6,
  requestsPerMinute: 60,
  lowerQualityIfNotAvailable: true,
  filtersExtras: false,
  filtersRepeats: false,
  filtersNonAlbums: false,
  filtersFeatures: false,
  filtersNonStudioAlbums: false,
  filtersNonRemaster: false,
};

export const configFormMachine = valueMachine({
  name: "streamrip-config-form",
  schema: ConfigFormSchema,
  initial: configFormInitial,
  events: {
    Hydrated: { config: StreamripConfigSchema },
    UpdatedFolder: { value: Schema.String },
    UpdatedQuality: { value: Schema.String },
    UpdatedConversionEnabled: { value: Schema.Boolean },
    UpdatedConversionCodec: { value: Schema.String },
    UpdatedArtworkEmbed: { value: Schema.Boolean },
    UpdatedArtworkSave: { value: Schema.Boolean },
    UpdatedLastfmSource: { value: Schema.String },
    UpdatedLastfmFallback: { value: Schema.String },
    UpdatedConcurrency: { value: Schema.Boolean },
    UpdatedMaxConnections: { value: Schema.Number },
    UpdatedRequestsPerMinute: { value: Schema.Number },
    UpdatedLowerQuality: { value: Schema.Boolean },
    UpdatedFiltersExtras: { value: Schema.Boolean },
    UpdatedFiltersRepeats: { value: Schema.Boolean },
    UpdatedFiltersNonAlbums: { value: Schema.Boolean },
    UpdatedFiltersFeatures: { value: Schema.Boolean },
    UpdatedFiltersNonStudioAlbums: { value: Schema.Boolean },
    UpdatedFiltersNonRemaster: { value: Schema.Boolean },
  },
  on: {
    Hydrated: (_state, { config }) => ({
      downloadsFolder: config.downloadsFolder,
      defaultQuality: String(config.defaultQuality),
      conversionEnabled: config.conversion.enabled,
      conversionCodec: config.conversion.codec,
      artworkEmbed: config.artwork.embed,
      artworkSave: config.artwork.saveArtwork,
      lastfmSource: config.lastfm.source,
      lastfmFallback: config.lastfm.fallbackSource,
      concurrency: config.concurrency,
      maxConnections: config.maxConnections,
      requestsPerMinute: config.requestsPerMinute,
      lowerQualityIfNotAvailable: config.lowerQualityIfNotAvailable,
      filtersExtras: config.filters.extras,
      filtersRepeats: config.filters.repeats,
      filtersNonAlbums: config.filters.nonAlbums,
      filtersFeatures: config.filters.features,
      filtersNonStudioAlbums: config.filters.nonStudioAlbums,
      filtersNonRemaster: config.filters.nonRemaster,
    }),
    UpdatedFolder: (state, { value }) => ({ ...state, downloadsFolder: value }),
    UpdatedQuality: (state, { value }) => ({ ...state, defaultQuality: value }),
    UpdatedConversionEnabled: (state, { value }) => ({ ...state, conversionEnabled: value }),
    UpdatedConversionCodec: (state, { value }) => ({ ...state, conversionCodec: value }),
    UpdatedArtworkEmbed: (state, { value }) => ({ ...state, artworkEmbed: value }),
    UpdatedArtworkSave: (state, { value }) => ({ ...state, artworkSave: value }),
    UpdatedLastfmSource: (state, { value }) => ({ ...state, lastfmSource: value }),
    UpdatedLastfmFallback: (state, { value }) => ({ ...state, lastfmFallback: value }),
    UpdatedConcurrency: (state, { value }) => ({ ...state, concurrency: value }),
    UpdatedMaxConnections: (state, { value }) => ({ ...state, maxConnections: value }),
    UpdatedRequestsPerMinute: (state, { value }) => ({ ...state, requestsPerMinute: value }),
    UpdatedLowerQuality: (state, { value }) => ({ ...state, lowerQualityIfNotAvailable: value }),
    UpdatedFiltersExtras: (state, { value }) => ({ ...state, filtersExtras: value }),
    UpdatedFiltersRepeats: (state, { value }) => ({ ...state, filtersRepeats: value }),
    UpdatedFiltersNonAlbums: (state, { value }) => ({ ...state, filtersNonAlbums: value }),
    UpdatedFiltersFeatures: (state, { value }) => ({ ...state, filtersFeatures: value }),
    UpdatedFiltersNonStudioAlbums: (state, { value }) => ({
      ...state,
      filtersNonStudioAlbums: value,
    }),
    UpdatedFiltersNonRemaster: (state, { value }) => ({ ...state, filtersNonRemaster: value }),
  },
});

const ConfigPatchSchema = Schema.Struct({
  downloadsFolder: Schema.String,
  defaultQuality: QualitySchema,
  conversion: Schema.Struct({
    enabled: Schema.Boolean,
    codec: CodecSchema,
    samplingRate: Schema.Int,
    bitDepth: BitDepthSchema,
  }),
  artwork: Schema.Struct({
    embed: Schema.Boolean,
    embedSize: CoverSizeSchema,
    embedMaxWidth: Schema.Int,
    saveArtwork: Schema.Boolean,
    savedMaxWidth: Schema.Int,
  }),
  filters: Schema.Struct({
    extras: Schema.Boolean,
    repeats: Schema.Boolean,
    nonAlbums: Schema.Boolean,
    features: Schema.Boolean,
    nonStudioAlbums: Schema.Boolean,
    nonRemaster: Schema.Boolean,
  }),
  lastfm: Schema.Struct({
    source: Schema.Union([SourceSchema, Schema.Literal("")]),
    fallbackSource: Schema.Union([SourceSchema, Schema.Literal("")]),
  }),
  concurrency: Schema.Boolean,
  maxConnections: Schema.Int,
  requestsPerMinute: Schema.Int,
  lowerQualityIfNotAvailable: Schema.Boolean,
});

export const saveConfigTask = valueMachine({
  name: "streamrip-save-config",
  schema: Schema.Null,
  initial: null,
  task: {
    input: ConfigPatchSchema,
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* callStreamripDecoded({
          schema: ConfigResponse,
          action: "config",
          input: { patch: input },
        });
        yield* reactivity.invalidate([sonarKeys("streamrip")]);
        yield* showToast({ message: t("streamrip.config.saved"), tone: "success" });
      }).pipe(
        Effect.catch((error) =>
          showToast({
            message: t("streamrip.config.failed", { detail: failureDetail(error) }),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

const CredentialsFormSchema = Schema.Struct({
  source: SourceSchema,
  qobuzEmail: Schema.String,
  qobuzPassword: Schema.String,
  qobuzAppId: Schema.String,
  qobuzUseAuthToken: Schema.Boolean,
  tidalUserId: Schema.String,
  tidalCountryCode: Schema.String,
  tidalAccessToken: Schema.String,
  tidalRefreshToken: Schema.String,
  deezerArl: Schema.String,
  soundcloudClientId: Schema.String,
  soundcloudAppVersion: Schema.String,
});

const credentialsInitial = {
  source: "qobuz" as const,
  qobuzEmail: "",
  qobuzPassword: "",
  qobuzAppId: "",
  qobuzUseAuthToken: false,
  tidalUserId: "",
  tidalCountryCode: "US",
  tidalAccessToken: "",
  tidalRefreshToken: "",
  deezerArl: "",
  soundcloudClientId: "",
  soundcloudAppVersion: "",
};

export const credentialsFormMachine = valueMachine({
  name: "streamrip-credentials-form",
  schema: CredentialsFormSchema,
  initial: credentialsInitial,
  events: {
    UpdatedSource: { value: SourceSchema },
    UpdatedQobuzEmail: { value: Schema.String },
    UpdatedQobuzPassword: { value: Schema.String },
    UpdatedQobuzAppId: { value: Schema.String },
    UpdatedQobuzUseAuthToken: { value: Schema.Boolean },
    UpdatedTidalUserId: { value: Schema.String },
    UpdatedTidalCountryCode: { value: Schema.String },
    UpdatedTidalAccessToken: { value: Schema.String },
    UpdatedTidalRefreshToken: { value: Schema.String },
    UpdatedDeezerArl: { value: Schema.String },
    UpdatedSoundcloudClientId: { value: Schema.String },
    UpdatedSoundcloudAppVersion: { value: Schema.String },
    Cleared: {},
  },
  on: {
    UpdatedSource: (state, { value }) => ({ ...state, source: value }),
    UpdatedQobuzEmail: (state, { value }) => ({ ...state, qobuzEmail: value }),
    UpdatedQobuzPassword: (state, { value }) => ({ ...state, qobuzPassword: value }),
    UpdatedQobuzAppId: (state, { value }) => ({ ...state, qobuzAppId: value }),
    UpdatedQobuzUseAuthToken: (state, { value }) => ({ ...state, qobuzUseAuthToken: value }),
    UpdatedTidalUserId: (state, { value }) => ({ ...state, tidalUserId: value }),
    UpdatedTidalCountryCode: (state, { value }) => ({ ...state, tidalCountryCode: value }),
    UpdatedTidalAccessToken: (state, { value }) => ({ ...state, tidalAccessToken: value }),
    UpdatedTidalRefreshToken: (state, { value }) => ({ ...state, tidalRefreshToken: value }),
    UpdatedDeezerArl: (state, { value }) => ({ ...state, deezerArl: value }),
    UpdatedSoundcloudClientId: (state, { value }) => ({ ...state, soundcloudClientId: value }),
    UpdatedSoundcloudAppVersion: (state, { value }) => ({
      ...state,
      soundcloudAppVersion: value,
    }),
    Cleared: (state) => ({ ...credentialsInitial, source: state.source }),
  },
});

const LoginCredentialsSchema = Schema.Struct({
  qobuz: Schema.optionalKey(
    Schema.Struct({
      emailOrUserId: Schema.String,
      passwordOrToken: Schema.String,
      appId: Schema.optionalKey(Schema.String),
      useAuthToken: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  tidal: Schema.optionalKey(
    Schema.Struct({
      userId: Schema.String,
      countryCode: Schema.String,
      accessToken: Schema.String,
      refreshToken: Schema.String,
      tokenExpiry: Schema.String,
    }),
  ),
  deezer: Schema.optionalKey(Schema.Struct({ arl: Schema.String })),
  soundcloud: Schema.optionalKey(
    Schema.Struct({ clientId: Schema.String, appVersion: Schema.String }),
  ),
});

const LoginInputSchema = Schema.Struct({
  source: SourceSchema,
  credentials: Schema.optionalKey(LoginCredentialsSchema),
});

const LoginTaskResultSchema = Schema.Struct({ saved: Schema.Boolean });

export const loginTask = valueMachine({
  name: "streamrip-login",
  schema: Schema.Null,
  initial: null,
  task: {
    input: LoginInputSchema,
    success: LoginTaskResultSchema,
    error: Schema.Never,
    run: ({ input }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const response = yield* callStreamripDecoded({
          schema: LoginResponse,
          action: "login",
          input,
        });
        yield* reactivity.invalidate([sonarKeys("streamrip")]);
        if (response.loggedIn) {
          yield* showToast({
            message: t("streamrip.login.success", { source: sourceLabel(response.source) }),
            tone: "success",
          });
          return { saved: input.credentials !== undefined };
        }
        yield* showToast({
          message: t("streamrip.login.refused", {
            source: sourceLabel(response.source),
            detail: response.error ?? t("streamrip.login.refusedNoDetail"),
          }),
          tone: "danger",
        });
        return { saved: false };
      }).pipe(
        Effect.catch((error) =>
          showToast({
            message: t("streamrip.login.failed", { detail: failureDetail(error) }),
            tone: "danger",
          }).pipe(Effect.as({ saved: false })),
        ),
      ),
  },
});

const SourcesStateSchema = Schema.Struct({
  loading: Schema.Boolean,
  result: Schema.NullOr(SourcesResponse),
  error: Schema.String,
});

export const sourcesMachine = valueMachine({
  name: "streamrip-sources",
  schema: SourcesStateSchema,
  initial: { loading: false, result: null, error: "" },
  events: {
    Started: {},
    Loaded: { result: SourcesResponse },
    Failed: { message: Schema.String },
  },
  on: {
    Started: (state) => ({ ...state, loading: true, error: "" }),
    Loaded: (state, { result }) => ({ ...state, loading: false, result }),
    Failed: (state, { message }) => ({ ...state, loading: false, error: message }),
  },
});

const RepairTaskInput = Schema.Struct({});

export const repairTask = valueMachine({
  name: "streamrip-repair",
  schema: Schema.Null,
  initial: null,
  task: {
    input: RepairTaskInput,
    success: Schema.Void,
    error: Schema.Never,
    run: () =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const response = yield* callStreamripDecoded({
          schema: RepairResponse,
          action: "repair",
        });
        yield* reactivity.invalidate([sonarKeys("streamrip")]);
        yield* showToast({
          message: t("streamrip.database.repaired", {
            repaired: String(response.repaired),
            remaining: String(response.remaining),
          }),
          tone: response.remaining === 0 ? "success" : "neutral",
        });
      }).pipe(
        Effect.catch((error) =>
          showToast({
            message: t("streamrip.database.repairFailed", { detail: failureDetail(error) }),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

export const credentialsComplete = (value: typeof CredentialsFormSchema.Type): boolean => {
  switch (value.source) {
    case "qobuz": {
      const email = value.qobuzEmail.trim();
      const password = value.qobuzPassword;
      return (
        (email.length === 0 && password.length === 0) || (email.length > 0 && password.length > 0)
      );
    }
    case "tidal": {
      const access = value.tidalAccessToken.trim();
      const refresh = value.tidalRefreshToken.trim();
      return (
        (access.length === 0 && refresh.length === 0) || (access.length > 0 && refresh.length > 0)
      );
    }
    case "deezer":
      return true;
    case "soundcloud": {
      const clientId = value.soundcloudClientId.trim();
      const version = value.soundcloudAppVersion.trim();
      return (
        (clientId.length === 0 && version.length === 0) ||
        (clientId.length > 0 && version.length > 0)
      );
    }
  }
};

export const buildLoginInput = (
  value: typeof CredentialsFormSchema.Type,
): typeof LoginInputSchema.Type | null => {
  if (!credentialsComplete(value)) return null;
  switch (value.source) {
    case "qobuz": {
      const email = value.qobuzEmail.trim();
      const password = value.qobuzPassword;
      if (email.length === 0 && password.length === 0) return { source: "qobuz" };
      const appId = value.qobuzAppId.trim();
      return {
        source: "qobuz",
        credentials: {
          qobuz: {
            emailOrUserId: email,
            passwordOrToken: password,
            ...(appId.length > 0 ? { appId } : {}),
            ...(value.qobuzUseAuthToken ? { useAuthToken: true } : {}),
          },
        },
      };
    }
    case "tidal": {
      const access = value.tidalAccessToken.trim();
      const refresh = value.tidalRefreshToken.trim();
      if (access.length === 0 && refresh.length === 0) return { source: "tidal" };
      const countryCode = value.tidalCountryCode.trim();
      return {
        source: "tidal",
        credentials: {
          tidal: {
            userId: value.tidalUserId.trim(),
            countryCode: countryCode.length > 0 ? countryCode : "US",
            accessToken: access,
            refreshToken: refresh,
            tokenExpiry: "0",
          },
        },
      };
    }
    case "deezer": {
      const arl = value.deezerArl.trim();
      if (arl.length === 0) return { source: "deezer" };
      return { source: "deezer", credentials: { deezer: { arl } } };
    }
    case "soundcloud": {
      const clientId = value.soundcloudClientId.trim();
      const appVersion = value.soundcloudAppVersion.trim();
      if (clientId.length === 0 && appVersion.length === 0) return { source: "soundcloud" };
      return {
        source: "soundcloud",
        credentials: { soundcloud: { clientId, appVersion } },
      };
    }
  }
};

export const SourceOptions = (): ReadonlyArray<{
  readonly value: string;
  readonly label: string;
}> => [
  { value: "", label: t("streamrip.download.default") },
  ...SOURCE_NAMES.map((source) => ({ value: source, label: sourceLabel(source) })),
];

export const CodecOptions = (): ReadonlyArray<{
  readonly value: string;
  readonly label: string;
}> => [
  { value: "", label: t("streamrip.codec.default") },
  ...CODECS.map((codec) => ({ value: codec, label: codecLabel(codec) })),
];

export const QualityOptions = (): ReadonlyArray<{
  readonly value: string;
  readonly label: string;
}> => QUALITY_CHOICES.map((value) => ({ value, label: qualityLabel(value) }));
