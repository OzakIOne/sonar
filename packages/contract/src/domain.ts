export const USER_ROLES = ["owner", "member"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const API_TOKEN_SCOPES = ["read", "write", "full"] as const;
export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export const SERVER_KEY_ACCESS = ["off", ...API_TOKEN_SCOPES] as const;
export type ServerKeyAccess = (typeof SERVER_KEY_ACCESS)[number];

export const SECURITY_ACTOR_KINDS = ["session", "api_token", "server_key"] as const;
export type SecurityActorKind = (typeof SECURITY_ACTOR_KINDS)[number];

export const SECURITY_EVENT_KINDS = [
  "token_created",
  "token_revoked",
  "token_new_address",
  "token_refused_address",
  "server_key_changed",
  "password_changed",
  "subsonic_password_set",
  "subsonic_password_removed",
  "account_created",
  "account_password_reset",
  "account_deleted",
  "federation_grant_created",
  "federation_grant_revoked",
] as const;
export type SecurityEventKind = (typeof SECURITY_EVENT_KINDS)[number];

export const SECURITY_ALERT_KINDS = [
  "token_created",
  "token_new_address",
  "token_refused_address",
] as const satisfies ReadonlyArray<SecurityEventKind>;

export const FACET_NAMES = [
  "genre",
  "mood",
  "contexte",
  "energie",
  "langue",
  "epoque",
  "version",
  "bpm",
  "custom",
] as const;
export type FacetName = (typeof FACET_NAMES)[number];

export const SCALAR_FACET_NAMES = ["energie", "bpm", "epoque"] as const;
export type ScalarFacetName = (typeof SCALAR_FACET_NAMES)[number];

export const VERSION_FACETS = [
  "original",
  "remix",
  "live",
  "edit",
  "sped-up",
  "slowed",
  "instrumental",
  "acapella",
  "extended",
] as const;
export type VersionFacet = (typeof VERSION_FACETS)[number];

export const SPECIAL_FILTERS = ["untagged", "explicit", "favorite", "missing"] as const;
export type SpecialFilter = (typeof SPECIAL_FILTERS)[number];

export const TAG_VALUE_TYPES = ["enum", "number", "date", "text"] as const;
export type TagValueType = (typeof TAG_VALUE_TYPES)[number];

export const TAG_SOURCES = ["manual", "auto", "import"] as const;
export type TagSource = (typeof TAG_SOURCES)[number];

export const TARGET_TYPES = ["track", "album", "artist"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

export const PLAYLIST_MODES = ["manual", "auto", "hybrid"] as const;
export type PlaylistMode = (typeof PLAYLIST_MODES)[number];

export const PLAYLIST_ITEM_ORIGINS = ["manual", "pin", "exclusion"] as const;
export type PlaylistItemOrigin = (typeof PLAYLIST_ITEM_ORIGINS)[number];

export const JOB_KINDS = ["scan", "acquire", "import", "transcode", "backfill"] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_STATES = ["queued", "running", "succeeded", "failed", "canceled"] as const;
export type JobState = (typeof JOB_STATES)[number];

export const ACQUISITION_PROVIDERS = ["qobuz", "deezer", "youtube", "local", "lidarr"] as const;
export type AcquisitionProvider = (typeof ACQUISITION_PROVIDERS)[number];

export const ACQUISITION_STATUSES = [
  "queued",
  "resolving",
  "downloading",
  "importing",
  "done",
  "failed",
  "canceled",
] as const;
export type AcquisitionStatus = (typeof ACQUISITION_STATUSES)[number];

export const ACQUISITION_ERROR_CODES = [
  "provider_unavailable",
  "not_found",
  "quality_rejected",
  "duplicate",
  "import_failed",
  "canceled",
] as const;
export type AcquisitionErrorCode = (typeof ACQUISITION_ERROR_CODES)[number];

export const RELEASE_TYPES = [
  "album",
  "single",
  "ep",
  "compilation",
  "soundtrack",
  "live",
] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];

export const TRACK_FORMATS = ["flac", "m4a", "mp3", "opus", "ogg", "wav"] as const;
export type TrackFormat = (typeof TRACK_FORMATS)[number];

export const AUDIO_MIME_BY_FORMAT: Readonly<Record<TrackFormat, string>> = {
  flac: "audio/flac",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  opus: "audio/ogg",
  ogg: "audio/ogg",
  wav: "audio/wav",
};

export const VIDEO_FORMATS = ["mp4", "webm", "mkv", "mov", "m4v"] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];

export const VIDEO_MIME_BY_FORMAT: Readonly<Record<VideoFormat, string>> = {
  mp4: "video/mp4",
  webm: "video/webm",
  mkv: "video/x-matroska",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
};

export const PLAY_SOURCES = ["web", "pwa", "api"] as const;
export type PlaySource = (typeof PLAY_SOURCES)[number];

export const COVER_KINDS = ["album", "artist", "playlist"] as const;
export type CoverKind = (typeof COVER_KINDS)[number];

export const IMPORT_SOURCES = ["ytmusic"] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];
