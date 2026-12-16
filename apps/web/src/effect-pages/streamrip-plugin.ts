import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { computed, untrack, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { ApiFailure, decodeInto, fetchFailure, sonarKeys } from "./queries.ts";

const t = createTranslator("fr");

const SOURCE_NAMES = ["qobuz", "tidal", "deezer", "soundcloud"] as const;
const MEDIA_TYPES = ["track", "album", "playlist", "artist", "label"] as const;
const CODECS = ["flac", "alac", "opus", "mp3", "vorbis", "aac"] as const;
const COVER_SIZES = ["thumbnail", "small", "large", "original"] as const;
const QUALITY_CHOICES = ["", "0", "1", "2", "3", "4"] as const;

const SourceSchema = Schema.Literals(SOURCE_NAMES);
const MediaTypeSchema = Schema.Literals(MEDIA_TYPES);
const CodecSchema = Schema.Literals(CODECS);
const CoverSizeSchema = Schema.Literals(COVER_SIZES);
const QualitySchema = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }));
const BitDepthSchema = Schema.Literals([16, 24]);

type SourceValue = (typeof SOURCE_NAMES)[number];
type CodecValue = (typeof CODECS)[number];
type QualityChoice = (typeof QUALITY_CHOICES)[number];

const styles = {
  grid: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
    gap: "4",
    alignItems: "start",
  }),
  card: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  form: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  field: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
  }),
  stackFields: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  checks: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
    gap: "2",
  }),
  toggle: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
  check: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    fontSize: "sm",
    cursor: "pointer",
  }),
  hint: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "xs",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  results: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    paddingTop: "3",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
  result: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    paddingBlock: "2",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  resultUrl: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "xs",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  files: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    fontSize: "2xs",
    color: "fgMuted",
  }),
  sourceList: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  sourceRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    paddingBlock: "1.5",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  statusOn: css.class({
    color: "success",
  }),
  statusOff: css.class({
    color: "fgMuted",
  }),
  dbSection: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
  }),
  dbHeading: css.class({
    margin: "0",
    fontSize: "xs",
    fontWeight: "semibold",
    color: "fgMuted",
  }),
  dbList: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    maxHeight: "140px",
    overflowY: "auto",
    margin: "0",
    padding: "0",
    listStyle: "none",
    fontSize: "2xs",
    fontFamily: "mono",
    color: "fgMuted",
  }),
  dbRow: css.class({
    overflowWrap: "anywhere",
  }),
  divider: css.class({
    paddingTop: "3",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
};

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

const sourceLabel = (source: SourceValue): string => t(sourceLabels[source]);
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

const parseQualityChoice = (value: string): number | null =>
  isQualityChoice(value) && value.length > 0
    ? Option.getOrNull(Schema.decodeUnknownOption(QualitySchema)(Number(value)))
    : null;

const parseSourceChoice = (value: string): SourceValue | null =>
  Option.getOrNull(Schema.decodeUnknownOption(SourceSchema)(value));

const parseCodecChoice = (value: string): CodecValue | null =>
  Option.getOrNull(Schema.decodeUnknownOption(CodecSchema)(value));

const outcomeStatusLabel = (status: string): string => {
  if (status === "done") return t("streamrip.download.outcome.done");
  if (status === "skipped") return t("streamrip.download.outcome.skipped");
  if (status === "failed") return t("streamrip.download.outcome.failed");
  return status;
};

const clampInt = (options: {
  readonly raw: string;
  readonly fallback: number;
  readonly minimum: number;
  readonly maximum: number;
}): number => {
  const value = Number.parseInt(options.raw, 10);
  if (!Number.isFinite(value)) return options.fallback;
  return Math.max(options.minimum, Math.min(options.maximum, value));
};

const detailOf = (error: ApiFailure): string =>
  error.detail.length > 0 ? error.detail : error.code;

const PluginFailure = Schema.Struct({ error: Schema.String });

const callStreamrip = (action: string, input: Schema.Json = {}) =>
  fetchFailure(() => api.plugins.action({ pluginId: "streamrip", action, input }));

const callStreamripDecoded = <Decoded extends Schema.Top>(options: {
  readonly schema: Decoded;
  readonly action: string;
  readonly input?: Schema.Json;
}) =>
  callStreamrip(options.action, options.input ?? {}).pipe(
    Effect.flatMap((response) =>
      decodeInto(options.schema)(response.result).pipe(
        Effect.catch((decodeError) =>
          Option.match(Schema.decodeUnknownOption(PluginFailure)(response.result), {
            onNone: () => Effect.fail(decodeError),
            onSome: (failure) =>
              Effect.fail(
                new ApiFailure({ code: "plugin_error", detail: failure.error, status: 200 }),
              ),
          }),
        ),
      ),
    ),
  );

const StreamripConfigSchema = Schema.Struct({
  downloadsFolder: Schema.String,
  sourceSubdirectories: Schema.Boolean,
  discSubdirectories: Schema.Boolean,
  concurrency: Schema.Boolean,
  maxConnections: Schema.Int,
  requestsPerMinute: Schema.Int,
  lowerQualityIfNotAvailable: Schema.Boolean,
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
});

const ConfigResponse = Schema.Struct({ config: StreamripConfigSchema });

const SourceStatusSchema = Schema.Struct({
  source: SourceSchema,
  loggedIn: Schema.Boolean,
});

const SourcesResponse = Schema.Struct({
  sources: Schema.Array(SourceStatusSchema),
});

const DownloadKeySchema = Schema.Struct({
  source: SourceSchema,
  mediaType: MediaTypeSchema,
  id: Schema.String,
});

const DatabaseResponse = Schema.Struct({
  downloads: Schema.Array(DownloadKeySchema),
  failed: Schema.Array(DownloadKeySchema),
  quarantined: Schema.Array(Schema.String),
});

const DownloadOutcomeSchema = Schema.Struct({
  url: Schema.String,
  status: Schema.String,
  files: Schema.Array(Schema.String),
  error: Schema.NullOr(Schema.String),
  source: Schema.optionalKey(SourceSchema),
  mediaType: Schema.optionalKey(MediaTypeSchema),
  id: Schema.optionalKey(Schema.String),
});

const DownloadResponseSchema = Schema.Union([
  DownloadOutcomeSchema,
  Schema.Struct({ results: Schema.Array(DownloadOutcomeSchema) }),
]);

const RepairResponse = Schema.Struct({
  repaired: Schema.Number,
  remaining: Schema.Number,
  results: Schema.Array(DownloadOutcomeSchema),
});

const LoginResponse = Schema.Struct({
  source: SourceSchema,
  loggedIn: Schema.Boolean,
  error: Schema.optionalKey(Schema.String),
});

const ConfigQuery = Query.make({
  name: "plugins/StreamripConfig",
  arg: Schema.Struct({}),
  lookup: () => callStreamripDecoded({ schema: ConfigResponse, action: "config" }),
  keys: () => [sonarKeys("streamrip")],
  staleTime: 0,
});

const DatabaseQuery = Query.make({
  name: "plugins/StreamripDatabase",
  arg: Schema.Struct({}),
  lookup: () =>
    callStreamripDecoded({
      schema: DatabaseResponse,
      action: "database",
      input: { op: "list" },
    }),
  keys: () => [sonarKeys("streamrip")],
  staleTime: 0,
});

const DownloadFormSchema = Schema.Struct({
  urls: Schema.String,
  quality: Schema.String,
  codec: Schema.String,
  source: Schema.String,
  fallbackSource: Schema.String,
});

const downloadFormMachine = valueMachine({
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

const downloadTask = valueMachine({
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
            message: t("streamrip.download.failed", { detail: detailOf(error) }),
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

const configFormMachine = valueMachine({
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

const saveConfigTask = valueMachine({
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
            message: t("streamrip.config.failed", { detail: detailOf(error) }),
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

const credentialsFormMachine = valueMachine({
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

const loginTask = valueMachine({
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
            message: t("streamrip.login.failed", { detail: detailOf(error) }),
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

const sourcesMachine = valueMachine({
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

const repairTask = valueMachine({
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
            message: t("streamrip.database.repairFailed", { detail: detailOf(error) }),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

const credentialsComplete = (value: typeof CredentialsFormSchema.Type): boolean => {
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

const buildLoginInput = (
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

const SourceOptions = (): ReadonlyArray<{ readonly value: string; readonly label: string }> => [
  { value: "", label: t("streamrip.download.default") },
  ...SOURCE_NAMES.map((source) => ({ value: source, label: sourceLabel(source) })),
];

const CodecOptions = (): ReadonlyArray<{ readonly value: string; readonly label: string }> => [
  { value: "", label: t("streamrip.codec.default") },
  ...CODECS.map((codec) => ({ value: codec, label: codecLabel(codec) })),
];

const QualityOptions = (): ReadonlyArray<{ readonly value: string; readonly label: string }> =>
  QUALITY_CHOICES.map((value) => ({ value, label: qualityLabel(value) }));

export const StreamripPanel = component(() =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const configResult = yield* ConfigQuery.use(() => ({}));
    const databaseResult = yield* DatabaseQuery.use(() => ({}));
    const downloadForm = yield* useMachine(downloadFormMachine);
    const download = yield* useMachine(downloadTask);
    const configForm = yield* useMachine(configFormMachine);
    const saveConfig = yield* useMachine(saveConfigTask);
    const credentialsForm = yield* useMachine(credentialsFormMachine);
    const login = yield* useMachine(loginTask);
    const sources = yield* useMachine(sourcesMachine);
    const repair = yield* useMachine(repairTask);

    let configHydrated = false;
    watch(() => {
      const current = configResult();
      if (!AsyncResult.isSuccess(current) || configHydrated) return;
      configHydrated = true;
      configForm.send.Hydrated({ config: current.value.config });
    });

    let sourcesRequested = false;
    const checkSources = () => {
      sourcesRequested = true;
      if (sources.value().loading) return;
      sources.send.Started();
      void run(
        callStreamripDecoded({ schema: SourcesResponse, action: "sources" }).pipe(
          Effect.match({
            onSuccess: (result) => sources.send.Loaded({ result }),
            onFailure: (error) => sources.send.Failed({ message: detailOf(error) }),
          }),
        ),
      );
    };

    watch(() => {
      const result = login.result();
      if (result?.saved !== true) return;
      untrack(() => {
        credentialsForm.send.Cleared();
        if (sourcesRequested) checkSources();
      });
    });

    const configReady = computed(() => AsyncResult.isSuccess(configResult()));
    const configFailed = computed(() => AsyncResult.isFailure(configResult()));
    const folderValid = computed(() => configForm.value().downloadsFolder.trim().length > 0);
    const credentialsValid = computed(() => credentialsComplete(credentialsForm.value()));
    const sourcesState = computed(() => sources.value());
    const downloadOutcomes = computed(() => download.result() ?? []);
    const refresh = () => {
      void run(reactivity.invalidate([sonarKeys("streamrip")]));
    };

    const submitDownload = () => {
      const value = downloadForm.value();
      const urls = value.urls
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (urls.length === 0) return;
      const quality = parseQualityChoice(value.quality);
      const codec = parseCodecChoice(value.codec);
      const source = parseSourceChoice(value.source);
      const fallbackSource = parseSourceChoice(value.fallbackSource);
      download.run({
        urls,
        ...(quality === null ? {} : { quality }),
        ...(codec === null ? {} : { codec }),
        ...(source === null ? {} : { source }),
        ...(fallbackSource === null ? {} : { fallbackSource }),
      });
    };

    const submitConfig = () => {
      const current = configResult();
      if (!AsyncResult.isSuccess(current)) return;
      const base = current.value.config;
      const value = configForm.value();
      const folder = value.downloadsFolder.trim();
      if (folder.length === 0) return;
      const defaultQuality = parseQualityChoice(value.defaultQuality) ?? base.defaultQuality;
      const codec = parseCodecChoice(value.conversionCodec) ?? base.conversion.codec;
      const lastfmSource = parseSourceChoice(value.lastfmSource) ?? "";
      const lastfmFallback = parseSourceChoice(value.lastfmFallback) ?? "";
      saveConfig.run({
        downloadsFolder: folder,
        defaultQuality,
        conversion: {
          ...base.conversion,
          enabled: value.conversionEnabled,
          codec,
        },
        artwork: {
          ...base.artwork,
          embed: value.artworkEmbed,
          saveArtwork: value.artworkSave,
        },
        filters: {
          extras: value.filtersExtras,
          repeats: value.filtersRepeats,
          nonAlbums: value.filtersNonAlbums,
          features: value.filtersFeatures,
          nonStudioAlbums: value.filtersNonStudioAlbums,
          nonRemaster: value.filtersNonRemaster,
        },
        lastfm: {
          source: lastfmSource,
          fallbackSource: lastfmFallback,
        },
        concurrency: value.concurrency,
        maxConnections: clampInt({
          raw: String(value.maxConnections),
          fallback: base.maxConnections,
          minimum: 1,
          maximum: 64,
        }),
        requestsPerMinute: clampInt({
          raw: String(value.requestsPerMinute),
          fallback: base.requestsPerMinute,
          minimum: 1,
          maximum: 600,
        }),
        lowerQualityIfNotAvailable: value.lowerQualityIfNotAvailable,
      });
    };

    const submitLogin = () => {
      const input = buildLoginInput(credentialsForm.value());
      if (input === null) return;
      login.run(input);
    };

    const textField = (options: {
      readonly id: string;
      readonly label: string;
      readonly value: () => string;
      readonly onChange: (value: string) => void;
      readonly type?: "text" | "password";
      readonly placeholder?: string;
      readonly invalid?: () => boolean;
    }) =>
      h.div(
        { class: styles.field },
        h.label({ for: options.id, class: ui.label }, options.label),
        h.input({
          id: options.id,
          type: options.type ?? "text",
          class: `input ${ui.input}`,
          autocomplete: "off",
          "aria-invalid":
            options.invalid === undefined
              ? undefined
              : () => (options.invalid?.() === true ? "true" : "false"),
          ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
          value: options.value,
          onInput: (event) => options.onChange(event.currentTarget.value),
        }),
      );

    const selectField = (options: {
      readonly id: string;
      readonly label: string;
      readonly value: () => string;
      readonly choices: ReadonlyArray<{ readonly value: string; readonly label: string }>;
      readonly onChange: (value: string) => void;
    }) =>
      h.div(
        { class: styles.field },
        h.label({ for: options.id, class: ui.label }, options.label),
        h.select(
          {
            id: options.id,
            class: `select ${ui.select}`,
            value: options.value,
            onChange: (event) => options.onChange(event.currentTarget.value),
          },
          ...options.choices.map((choice) => h.option({ value: choice.value }, choice.label)),
        ),
      );

    const toggleField = (options: {
      readonly checked: () => boolean;
      readonly onChange: (checked: boolean) => void;
      readonly label: string;
    }) =>
      h.label(
        { class: styles.check },
        h.input({
          type: "checkbox",
          checked: options.checked,
          onChange: (event) => options.onChange(event.currentTarget.checked),
        }),
        h.span(options.label),
      );

    const downloadFormView = () =>
      h.div(
        { class: styles.form },
        h.label({ for: "streamrip-urls", class: ui.label }, t("streamrip.download.urls")),
        h.textarea({
          id: "streamrip-urls",
          class: `textarea ${ui.textarea}`,
          rows: 4,
          placeholder: t("streamrip.download.urlsPlaceholder"),
          value: () => downloadForm.value().urls,
          onInput: (event) => downloadForm.send.UpdatedUrls({ value: event.currentTarget.value }),
        }),
        h.div(
          { class: styles.stackFields },
          selectField({
            id: "streamrip-download-quality",
            label: t("streamrip.download.quality"),
            value: () => downloadForm.value().quality,
            choices: QualityOptions(),
            onChange: (value) => downloadForm.send.UpdatedQuality({ value }),
          }),
          selectField({
            id: "streamrip-download-codec",
            label: t("streamrip.download.codec"),
            value: () => downloadForm.value().codec,
            choices: CodecOptions(),
            onChange: (value) => downloadForm.send.UpdatedCodec({ value }),
          }),
          selectField({
            id: "streamrip-download-source",
            label: t("streamrip.download.source"),
            value: () => downloadForm.value().source,
            choices: SourceOptions(),
            onChange: (value) => downloadForm.send.UpdatedSource({ value }),
          }),
          selectField({
            id: "streamrip-download-fallback",
            label: t("streamrip.download.fallbackSource"),
            value: () => downloadForm.value().fallbackSource,
            choices: SourceOptions(),
            onChange: (value) => downloadForm.send.UpdatedFallbackSource({ value }),
          }),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
              disabled: () => download.running() || downloadForm.value().urls.trim().length === 0,
              onClick: submitDownload,
            },
            () =>
              download.running() ? t("streamrip.download.running") : t("streamrip.download.submit"),
          ),
        ),
      );

    const downloadResultsView = () => {
      const outcomes = downloadOutcomes();
      if (outcomes.length === 0) return null;
      return h.div(
        { class: styles.results },
        h.h3({ class: ui.sectionTitle }, t("streamrip.download.resultTitle")),
        For({
          each: downloadOutcomes,
          key: (outcome) =>
            `${outcome.url}:${outcome.status}:${outcome.id ?? ""}:${String(outcome.files.length)}`,
          children: (outcome) => {
            const status = outcome.status;
            return h.div(
              { class: styles.result },
              h.div(
                { class: ui.rowBetween },
                h.span({ class: ui.badge }, outcomeStatusLabel(status)),
                outcome.source === undefined
                  ? null
                  : h.span(
                      { class: `muted ${ui.muted}` },
                      [sourceLabel(outcome.source), outcome.mediaType, outcome.id]
                        .filter((part): part is string => part !== undefined)
                        .join(" · "),
                    ),
              ),
              h.p({ class: styles.resultUrl, title: outcome.url }, outcome.url),
              outcome.files.length === 0
                ? null
                : h.div(
                    { class: styles.files },
                    h.span(t("streamrip.download.files")),
                    ...outcome.files.map((file) => h.code({ class: "mono" }, file)),
                  ),
              outcome.error === null
                ? null
                : h.p({ class: `error ${ui.error}`, role: "alert" }, outcome.error),
            );
          },
        }),
      );
    };

    const configFormView = () => {
      const value = configForm.value;
      return h.div(
        { class: styles.form },
        h.div(
          { class: styles.field },
          h.label(
            { for: "streamrip-downloads-folder", class: ui.label },
            t("streamrip.config.folder"),
          ),
          h.input({
            id: "streamrip-downloads-folder",
            type: "text",
            class: `input ${ui.input}`,
            autocomplete: "off",
            "aria-invalid": () => (folderValid() ? "false" : "true"),
            value: () => value().downloadsFolder,
            onInput: (event) => configForm.send.UpdatedFolder({ value: event.currentTarget.value }),
          }),
          Show({
            when: () => !folderValid(),
            children: () =>
              h.p(
                { class: `error ${ui.error} ${styles.hint}`, role: "alert" },
                t("streamrip.config.folderRequired"),
              ),
          }),
        ),
        h.div(
          { class: styles.stackFields },
          selectField({
            id: "streamrip-default-quality",
            label: t("streamrip.config.quality"),
            value: () => value().defaultQuality,
            choices: QualityOptions().filter((choice) => choice.value.length > 0),
            onChange: (next) => configForm.send.UpdatedQuality({ value: next }),
          }),
          selectField({
            id: "streamrip-conversion-codec",
            label: t("streamrip.config.conversionCodec"),
            value: () => value().conversionCodec,
            choices: CodecOptions().filter((choice) => choice.value.length > 0),
            onChange: (next) => configForm.send.UpdatedConversionCodec({ value: next }),
          }),
        ),
        h.div(
          { class: styles.checks },
          toggleField({
            checked: () => value().conversionEnabled,
            onChange: (checked) => configForm.send.UpdatedConversionEnabled({ value: checked }),
            label: t("streamrip.config.conversion"),
          }),
          toggleField({
            checked: () => value().artworkEmbed,
            onChange: (checked) => configForm.send.UpdatedArtworkEmbed({ value: checked }),
            label: t("streamrip.config.artwork"),
          }),
          toggleField({
            checked: () => value().artworkSave,
            onChange: (checked) => configForm.send.UpdatedArtworkSave({ value: checked }),
            label: t("streamrip.config.saveArtwork"),
          }),
          toggleField({
            checked: () => value().concurrency,
            onChange: (checked) => configForm.send.UpdatedConcurrency({ value: checked }),
            label: t("streamrip.config.concurrency"),
          }),
          toggleField({
            checked: () => value().lowerQualityIfNotAvailable,
            onChange: (checked) => configForm.send.UpdatedLowerQuality({ value: checked }),
            label: t("streamrip.config.lowerQuality"),
          }),
        ),
        h.div(
          { class: styles.stackFields },
          selectField({
            id: "streamrip-lastfm-source",
            label: t("streamrip.config.lastfmSource"),
            value: () => value().lastfmSource,
            choices: SourceOptions(),
            onChange: (next) => configForm.send.UpdatedLastfmSource({ value: next }),
          }),
          selectField({
            id: "streamrip-lastfm-fallback",
            label: t("streamrip.config.lastfmFallback"),
            value: () => value().lastfmFallback,
            choices: SourceOptions(),
            onChange: (next) => configForm.send.UpdatedLastfmFallback({ value: next }),
          }),
        ),
        h.div(
          { class: styles.stackFields },
          h.div(
            { class: styles.field },
            h.label(
              { for: "streamrip-max-connections", class: ui.label },
              t("streamrip.config.maxConnections"),
            ),
            h.input({
              id: "streamrip-max-connections",
              type: "number",
              min: "1",
              max: "64",
              class: `input ${ui.input}`,
              value: () => String(value().maxConnections),
              onInput: (event) =>
                configForm.send.UpdatedMaxConnections({
                  value: clampInt({
                    raw: event.currentTarget.value,
                    fallback: value().maxConnections,
                    minimum: 1,
                    maximum: 64,
                  }),
                }),
            }),
          ),
          h.div(
            { class: styles.field },
            h.label(
              { for: "streamrip-requests-per-minute", class: ui.label },
              t("streamrip.config.requestsPerMinute"),
            ),
            h.input({
              id: "streamrip-requests-per-minute",
              type: "number",
              min: "1",
              max: "600",
              class: `input ${ui.input}`,
              value: () => String(value().requestsPerMinute),
              onInput: (event) =>
                configForm.send.UpdatedRequestsPerMinute({
                  value: clampInt({
                    raw: event.currentTarget.value,
                    fallback: value().requestsPerMinute,
                    minimum: 1,
                    maximum: 600,
                  }),
                }),
            }),
          ),
        ),
        h.div(
          { class: styles.field },
          h.span({ class: ui.label }, t("streamrip.config.filters")),
          h.div(
            { class: styles.checks },
            toggleField({
              checked: () => value().filtersExtras,
              onChange: (checked) => configForm.send.UpdatedFiltersExtras({ value: checked }),
              label: t("streamrip.config.filter.extras"),
            }),
            toggleField({
              checked: () => value().filtersRepeats,
              onChange: (checked) => configForm.send.UpdatedFiltersRepeats({ value: checked }),
              label: t("streamrip.config.filter.repeats"),
            }),
            toggleField({
              checked: () => value().filtersNonAlbums,
              onChange: (checked) => configForm.send.UpdatedFiltersNonAlbums({ value: checked }),
              label: t("streamrip.config.filter.nonAlbums"),
            }),
            toggleField({
              checked: () => value().filtersFeatures,
              onChange: (checked) => configForm.send.UpdatedFiltersFeatures({ value: checked }),
              label: t("streamrip.config.filter.features"),
            }),
            toggleField({
              checked: () => value().filtersNonStudioAlbums,
              onChange: (checked) =>
                configForm.send.UpdatedFiltersNonStudioAlbums({ value: checked }),
              label: t("streamrip.config.filter.nonStudioAlbums"),
            }),
            toggleField({
              checked: () => value().filtersNonRemaster,
              onChange: (checked) => configForm.send.UpdatedFiltersNonRemaster({ value: checked }),
              label: t("streamrip.config.filter.nonRemaster"),
            }),
          ),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
              disabled: () => saveConfig.running() || !configReady() || !folderValid(),
              onClick: submitConfig,
            },
            t("streamrip.config.save"),
          ),
        ),
      );
    };

    const credentialsFieldsView = () => {
      const value = credentialsForm.value();
      if (value.source === "qobuz") {
        return h.div(
          { class: styles.form },
          textField({
            id: "streamrip-qobuz-email",
            label: t("streamrip.login.qobuz.email"),
            value: () => credentialsForm.value().qobuzEmail,
            onChange: (next) => credentialsForm.send.UpdatedQobuzEmail({ value: next }),
          }),
          textField({
            id: "streamrip-qobuz-password",
            label: t("streamrip.login.qobuz.password"),
            value: () => credentialsForm.value().qobuzPassword,
            onChange: (next) => credentialsForm.send.UpdatedQobuzPassword({ value: next }),
            type: "password",
          }),
          textField({
            id: "streamrip-qobuz-app-id",
            label: t("streamrip.login.qobuz.appId"),
            value: () => credentialsForm.value().qobuzAppId,
            onChange: (next) => credentialsForm.send.UpdatedQobuzAppId({ value: next }),
          }),
          toggleField({
            checked: () => credentialsForm.value().qobuzUseAuthToken,
            onChange: (checked) =>
              credentialsForm.send.UpdatedQobuzUseAuthToken({ value: checked }),
            label: t("streamrip.login.qobuz.useAuthToken"),
          }),
        );
      }
      if (value.source === "tidal") {
        return h.div(
          { class: styles.form },
          h.div(
            { class: styles.stackFields },
            textField({
              id: "streamrip-tidal-user-id",
              label: t("streamrip.login.tidal.userId"),
              value: () => credentialsForm.value().tidalUserId,
              onChange: (next) => credentialsForm.send.UpdatedTidalUserId({ value: next }),
            }),
            textField({
              id: "streamrip-tidal-country-code",
              label: t("streamrip.login.tidal.countryCode"),
              value: () => credentialsForm.value().tidalCountryCode,
              onChange: (next) => credentialsForm.send.UpdatedTidalCountryCode({ value: next }),
            }),
          ),
          textField({
            id: "streamrip-tidal-access-token",
            label: t("streamrip.login.tidal.accessToken"),
            value: () => credentialsForm.value().tidalAccessToken,
            onChange: (next) => credentialsForm.send.UpdatedTidalAccessToken({ value: next }),
            type: "password",
          }),
          textField({
            id: "streamrip-tidal-refresh-token",
            label: t("streamrip.login.tidal.refreshToken"),
            value: () => credentialsForm.value().tidalRefreshToken,
            onChange: (next) => credentialsForm.send.UpdatedTidalRefreshToken({ value: next }),
            type: "password",
          }),
        );
      }
      if (value.source === "deezer") {
        return h.div(
          { class: styles.form },
          textField({
            id: "streamrip-deezer-arl",
            label: t("streamrip.login.deezer.arl"),
            value: () => credentialsForm.value().deezerArl,
            onChange: (next) => credentialsForm.send.UpdatedDeezerArl({ value: next }),
            type: "password",
          }),
        );
      }
      return h.div(
        { class: styles.form },
        textField({
          id: "streamrip-soundcloud-client-id",
          label: t("streamrip.login.soundcloud.clientId"),
          value: () => credentialsForm.value().soundcloudClientId,
          onChange: (next) => credentialsForm.send.UpdatedSoundcloudClientId({ value: next }),
          type: "password",
        }),
        textField({
          id: "streamrip-soundcloud-app-version",
          label: t("streamrip.login.soundcloud.appVersion"),
          value: () => credentialsForm.value().soundcloudAppVersion,
          onChange: (next) => credentialsForm.send.UpdatedSoundcloudAppVersion({ value: next }),
        }),
      );
    };

    const sourcesResultView = () => {
      const current = sourcesState();
      if (current.loading) return SkeletonRows(2);
      if (current.result === null) return null;
      return h.div(
        { class: styles.sourceList },
        For({
          each: () => current.result?.sources ?? [],
          key: (status) => status.source,
          children: (status) =>
            h.div(
              {
                class: styles.sourceRow,
                "data-source": status.source,
                "data-status": status.loggedIn ? "connected" : "disconnected",
              },
              h.span(sourceLabel(status.source)),
              h.span(
                {
                  class: `badge ${ui.badge} ${status.loggedIn ? styles.statusOn : styles.statusOff}`,
                },
                status.loggedIn
                  ? t("streamrip.sources.connected")
                  : t("streamrip.sources.disconnected"),
              ),
            ),
        }),
      );
    };

    const databaseView = () =>
      AsyncResult.match(databaseResult(), {
        onInitial: () => SkeletonRows(2),
        onFailure: () =>
          LoadError({ message: t("streamrip.database.loadFailed"), onRetry: refresh }),
        onSuccess: ({ value }) => {
          const sections = [
            {
              key: "downloads",
              title: t("streamrip.database.downloads"),
              items: value.downloads.map(
                (item) => `${sourceLabel(item.source)} · ${item.mediaType} · ${item.id}`,
              ),
            },
            {
              key: "failed",
              title: t("streamrip.database.failed"),
              items: value.failed.map(
                (item) => `${sourceLabel(item.source)} · ${item.mediaType} · ${item.id}`,
              ),
            },
            {
              key: "quarantined",
              title: t("streamrip.database.quarantined"),
              items: [...value.quarantined],
            },
          ];
          return h.div(
            { class: styles.form },
            ...sections.map((section) =>
              h.div(
                { class: styles.dbSection },
                h.h3({ class: styles.dbHeading }, `${section.title} (${section.items.length})`),
                section.items.length === 0
                  ? h.p(
                      { class: `muted ${ui.muted} ${styles.hint}` },
                      t("streamrip.database.empty"),
                    )
                  : h.ul(
                      { class: styles.dbList },
                      ...section.items.map((item) => h.li({ class: styles.dbRow }, item)),
                    ),
              ),
            ),
            h.div(
              { class: styles.actions },
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                  disabled: repair.running,
                  onClick: () => repair.run({}),
                },
                repair.running()
                  ? t("streamrip.database.repairing")
                  : t("streamrip.database.repair"),
              ),
            ),
          );
        },
      });

    return h.div(
      { class: `streamrip-panel ${styles.grid}` },
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("streamrip.download.title")),
        h.p({ class: `muted ${ui.muted}` }, t("streamrip.download.intro")),
        downloadFormView(),
        downloadResultsView,
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("streamrip.config.title")),
        h.p({ class: `muted ${ui.muted}` }, t("streamrip.config.intro")),
        Show({
          when: configFailed,
          children: () =>
            LoadError({ message: t("streamrip.config.loadFailed"), onRetry: refresh }),
        }),
        configFormView(),
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.h2({ class: ui.sectionTitle }, t("streamrip.sources.title")),
        h.p({ class: `muted ${ui.muted}` }, t("streamrip.sources.intro")),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
              disabled: () => sourcesState().loading,
              onClick: checkSources,
            },
            () =>
              sourcesState().loading
                ? t("streamrip.sources.checking")
                : t("streamrip.sources.check"),
          ),
        ),
        Show({
          when: () => sourcesState().error.length > 0,
          children: () =>
            h.p(
              { class: `error ${ui.error}`, role: "alert" },
              t("streamrip.sources.failed", { detail: sourcesState().error }),
            ),
        }),
        sourcesResultView,
        h.div(
          { class: `${styles.divider} ${styles.form}` },
          h.h3({ class: ui.sectionTitle }, t("streamrip.login.title")),
          h.p({ class: `muted ${ui.muted}` }, t("streamrip.login.intro")),
          selectField({
            id: "streamrip-login-source",
            label: t("streamrip.login.source"),
            value: () => credentialsForm.value().source,
            choices: SOURCE_NAMES.map((source) => ({
              value: source,
              label: sourceLabel(source),
            })),
            onChange: (next) => {
              const parsed = parseSourceChoice(next);
              if (parsed !== null) credentialsForm.send.UpdatedSource({ value: parsed });
            },
          }),
          credentialsFieldsView,
          Show({
            when: () => !credentialsValid(),
            children: () =>
              h.p(
                { class: `error ${ui.error} ${styles.hint}`, role: "alert" },
                t("streamrip.login.incomplete"),
              ),
          }),
          h.div(
            { class: styles.actions },
            h.button(
              {
                type: "button",
                class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                disabled: () => login.running() || !credentialsValid(),
                onClick: submitLogin,
              },
              () => (login.running() ? t("streamrip.login.running") : t("streamrip.login.submit")),
            ),
          ),
        ),
      ),
      h.div(
        { class: `panel ${ui.card} ${styles.card}` },
        h.div(
          { class: ui.rowBetween },
          h.h2({ class: ui.sectionTitle }, t("streamrip.database.title")),
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
              onClick: refresh,
            },
            t("streamrip.database.refresh"),
          ),
        ),
        h.p({ class: `muted ${ui.muted}` }, t("streamrip.database.intro")),
        databaseView,
      ),
    );
  }),
);
