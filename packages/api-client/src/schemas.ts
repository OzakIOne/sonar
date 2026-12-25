import { Schema } from "effect";
import type { components } from "./generated.ts";

type OpenApiSchemas = components["schemas"];

type AssertCompatible<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type RequireAllTrue<T extends ReadonlyArray<true>> = T;

export const Uuid = Schema.String;
export const Timestamp = Schema.String;
export const ReleaseDate = Schema.String;
export const TagValue = Schema.NullOr(Schema.Union([Schema.String, Schema.Number]));

export const USER_ROLES = ["owner", "member"] as const;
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
export const SPECIAL_FILTERS = ["untagged", "explicit", "favorite", "missing"] as const;
export const TAG_VALUE_TYPES = ["enum", "number", "date", "text"] as const;
export const TAG_SOURCES = ["manual", "auto", "import"] as const;
export const TARGET_TYPES = ["track", "album", "artist"] as const;
export const PLAYLIST_MODES = ["manual", "auto", "hybrid"] as const;
export const PLAYLIST_ITEM_ORIGINS = ["manual", "pin", "exclusion"] as const;
export const JOB_KINDS = ["scan", "acquire", "import", "transcode", "backfill"] as const;
export const JOB_STATES = ["queued", "running", "succeeded", "failed", "canceled"] as const;
export const ACQUISITION_PROVIDERS = ["qobuz", "deezer", "youtube", "local", "lidarr"] as const;
export const ACQUISITION_STATUSES = [
  "queued",
  "resolving",
  "downloading",
  "importing",
  "done",
  "failed",
  "canceled",
] as const;
export const ACQUISITION_ERROR_CODES = [
  "provider_unavailable",
  "not_found",
  "quality_rejected",
  "duplicate",
  "import_failed",
  "canceled",
] as const;
export const RELEASE_TYPES = [
  "album",
  "single",
  "ep",
  "compilation",
  "soundtrack",
  "live",
] as const;
export const TRACK_FORMATS = ["flac", "m4a", "mp3", "opus", "ogg", "wav"] as const;
export const VIDEO_FORMATS = ["mp4", "webm", "mkv", "mov", "m4v"] as const;
export const PLAY_SOURCES = ["web", "pwa", "api"] as const;
export const COVER_KINDS = ["album", "artist", "playlist"] as const;
export const HEALTH_STATUSES = ["ok", "degraded"] as const;
export const COMPONENT_STATUSES = ["ok", "degraded", "unavailable"] as const;
export const IMPORT_SOURCES = ["ytmusic"] as const;

export const UserRole = Schema.Literals(USER_ROLES);
export const FacetName = Schema.Literals(FACET_NAMES);
export const VersionFacet = Schema.Literals(VERSION_FACETS);
export const SpecialFilter = Schema.Literals(SPECIAL_FILTERS);
export const TagValueType = Schema.Literals(TAG_VALUE_TYPES);
export const TagSource = Schema.Literals(TAG_SOURCES);
export const TargetType = Schema.Literals(TARGET_TYPES);
export const PlaylistMode = Schema.Literals(PLAYLIST_MODES);
export const PlaylistItemOrigin = Schema.Literals(PLAYLIST_ITEM_ORIGINS);
export const JobKind = Schema.Literals(JOB_KINDS);
export const JobState = Schema.Literals(JOB_STATES);
export const AcquisitionProvider = Schema.Literals(ACQUISITION_PROVIDERS);
export const AcquisitionStatus = Schema.Literals(ACQUISITION_STATUSES);
export const AcquisitionErrorCode = Schema.Literals(ACQUISITION_ERROR_CODES);
export const ReleaseType = Schema.Literals(RELEASE_TYPES);
export const TrackFormat = Schema.Literals(TRACK_FORMATS);
export const VideoFormat = Schema.Literals(VIDEO_FORMATS);
export const PlaySource = Schema.Literals(PLAY_SOURCES);
export const CoverKind = Schema.Literals(COVER_KINDS);
export const HealthStatus = Schema.Literals(HEALTH_STATUSES);
export const ComponentStatus = Schema.Literals(COMPONENT_STATUSES);
export const ImportSource = Schema.Literals(IMPORT_SOURCES);
export const ContractVersion = Schema.Literal("v1");

export const AppearanceSettings = Schema.Struct({
  theme: Schema.NullOr(Schema.String),
  locale: Schema.NullOr(Schema.Literals(["fr", "en"])),
});

export const ScrobblingStatus = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  lastfmConnected: Schema.Boolean,
  lastfmUsername: Schema.optionalKey(Schema.NullOr(Schema.String)),
  listenbrainzConnected: Schema.Boolean,
  listenbrainzUsername: Schema.optionalKey(Schema.NullOr(Schema.String)),
  pendingScrobbles: Schema.optionalKey(Schema.Number),
  lastDeliveredAt: Schema.optionalKey(Schema.NullOr(Timestamp)),
  lastError: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export const ScrobbleRetryResult = Schema.Struct({
  delivered: Schema.Number,
  failed: Schema.Number,
});

export const Scrobbler = Schema.Struct({
  pluginId: Schema.String,
  scrobblerId: Schema.String,
  name: Schema.String,
  description: Schema.String,
  fields: Schema.mutable(Schema.Array(Schema.Literals(["username", "password", "token"]))),
  selfHosted: Schema.Boolean,
  address: Schema.NullOr(Schema.String),
  available: Schema.Boolean,
  connected: Schema.Boolean,
  username: Schema.NullOr(Schema.String),
  pendingScrobbles: Schema.Number,
  lastError: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export const ScrobblerList = Schema.Struct({
  items: Schema.mutable(Schema.Array(Scrobbler)),
});

export const User = Schema.Struct({
  id: Uuid,
  username: Schema.String,
  displayName: Schema.String,
  role: UserRole,
  createdAt: Timestamp,
  lastSeenAt: Schema.optionalKey(Schema.NullOr(Timestamp)),
  scrobbling: ScrobblingStatus,
});

export const ArtistRef = Schema.Struct({
  id: Uuid,
  name: Schema.String,
  role: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export const Artist = Schema.Struct({
  id: Uuid,
  name: Schema.String,
  sortName: Schema.String,
  mbid: Schema.NullOr(Schema.String),
  imageId: Schema.NullOr(Uuid),
  trackCount: Schema.Number,
  albumCount: Schema.Number,
  addedAt: Timestamp,
});

export const Album = Schema.Struct({
  id: Uuid,
  title: Schema.String,
  sortTitle: Schema.String,
  year: Schema.NullOr(Schema.Number),
  releaseDate: Schema.NullOr(ReleaseDate),
  releaseType: ReleaseType,
  mbid: Schema.NullOr(Schema.String),
  coverId: Schema.NullOr(Uuid),
  trackCount: Schema.Number,
  durationMs: Schema.Number,
  addedAt: Timestamp,
  artists: Schema.mutable(Schema.Array(ArtistRef)),
});

export const Tag = Schema.Struct({
  id: Uuid,
  facet: FacetName,
  slug: Schema.String,
  name: Schema.String,
  color: Schema.NullOr(Schema.String),
  hidden: Schema.Boolean,
  valueType: TagValueType,
  parents: Schema.mutable(Schema.Array(Uuid)),
  aliases: Schema.mutable(Schema.Array(Schema.String)),
  createdAt: Timestamp,
});

export const FacetValue = Schema.Struct({
  value: Schema.String,
  count: Schema.Number,
  tagId: Schema.optionalKey(Schema.NullOr(Uuid)),
});

export const Facet = Schema.Struct({
  name: FacetName,
  valueType: TagValueType,
  multiValued: Schema.Boolean,
  tagCount: Schema.Number,
  values: Schema.optionalKey(Schema.mutable(Schema.Array(FacetValue))),
});

export const AssertionVia = Schema.Struct({
  type: TargetType,
  id: Uuid,
});

export const AssertionView = Schema.Struct({
  tag: Tag,
  value: TagValue,
  source: TagSource,
  inherited: Schema.Boolean,
  via: Schema.NullOr(AssertionVia),
});

export const Track = Schema.Struct({
  id: Uuid,
  title: Schema.String,
  albumId: Uuid,
  albumTitle: Schema.String,
  coverId: Schema.NullOr(Schema.String),
  artists: Schema.mutable(Schema.Array(ArtistRef)),
  trackNo: Schema.NullOr(Schema.Number),
  discNo: Schema.NullOr(Schema.Number),
  durationMs: Schema.Number,
  addedAt: Timestamp,
  releaseDate: Schema.NullOr(ReleaseDate),
  isrc: Schema.NullOr(Schema.String),
  mbid: Schema.NullOr(Schema.String),
  path: Schema.String,
  format: TrackFormat,
  bitRate: Schema.NullOr(Schema.Number),
  sampleRate: Schema.NullOr(Schema.Number),
  channels: Schema.NullOr(Schema.Number),
  loudnessLufs: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  loudnessPeakDb: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  sizeBytes: Schema.Number,
  explicit: Schema.Boolean,
  favorite: Schema.Boolean,
  playCount: Schema.Number,
  lastPlayedAt: Schema.NullOr(Timestamp),
  tags: Schema.mutable(Schema.Array(AssertionView)),
  version: Schema.optionalKey(Schema.NullOr(VersionFacet)),
});

export const Video = Schema.Struct({
  id: Uuid,
  title: Schema.String,
  durationMs: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
  format: VideoFormat,
  sizeBytes: Schema.Number,
  addedAt: Timestamp,
  path: Schema.String,
});

export const LyricLine = Schema.Struct({
  timeMs: Schema.NullOr(Schema.Number),
  text: Schema.String,
});

export const LyricsSource = Schema.Literals(["local", "lrclib", "none"]);

export const TrackLyrics = Schema.Struct({
  trackId: Uuid,
  source: LyricsSource,
  synced: Schema.Boolean,
  lines: Schema.mutable(Schema.Array(LyricLine)),
  plain: Schema.NullOr(Schema.String),
  attribution: Schema.NullOr(Schema.String),
});

export const ShareTargetType = Schema.Literals(["track", "album", "playlist"]);

export const ShareLink = Schema.Struct({
  id: Uuid,
  token: Schema.String,
  targetType: ShareTargetType,
  targetId: Uuid,
  path: Schema.String,
  createdAt: Timestamp,
  expiresAt: Schema.NullOr(Timestamp),
});

export const ShareLinkList = Schema.Struct({
  items: Schema.mutable(Schema.Array(ShareLink)),
});

export const PublicShareTrack = Schema.Struct({
  title: Schema.String,
  artists: Schema.String,
  durationMs: Schema.Number,
});

export const PublicShare = Schema.Struct({
  token: Schema.String,
  targetType: ShareTargetType,
  title: Schema.String,
  subtitle: Schema.String,
  description: Schema.String,
  tracks: Schema.mutable(Schema.Array(PublicShareTrack)),
  createdAt: Timestamp,
  expiresAt: Schema.NullOr(Timestamp),
});

export const PlaybackPlayerRegistration = Schema.Struct({
  playerId: Uuid,
  proof: Schema.String,
});

export const PlaybackSnapshot = Schema.Struct({
  trackIds: Schema.mutable(Schema.Array(Uuid)),
  currentIndex: Schema.Number,
  positionMs: Schema.Number,
  wasPlaying: Schema.Boolean,
});

export const PlaybackOffered = Schema.Struct({
  state: Schema.Literal("offered"),
  offerId: Uuid,
  sourcePlayerId: Uuid,
  sourceName: Schema.String,
  controlVersion: Schema.Number,
  expiresAt: Timestamp,
});

export const PlaybackPending = Schema.Struct({
  state: Schema.Literal("pending"),
  offerId: Uuid,
  sourcePlayerId: Uuid,
  destinationPlayerId: Uuid,
  destinationName: Schema.String,
  requestId: Uuid,
  controlVersion: Schema.Number,
  expiresAt: Timestamp,
});

export const PlaybackGranted = Schema.Struct({
  state: Schema.Literal("granted"),
  offerId: Uuid,
  sourcePlayerId: Uuid,
  destinationPlayerId: Uuid,
  destinationName: Schema.String,
  requestId: Uuid,
  controlVersion: Schema.Number,
  snapshot: PlaybackSnapshot,
});

export const PlaybackExpired = Schema.Struct({
  state: Schema.Literal("expired"),
  offerId: Uuid,
  controlVersion: Schema.Number,
  expiresAt: Timestamp,
});

export const PlaybackHandoff = Schema.Union([
  PlaybackOffered,
  PlaybackPending,
  PlaybackGranted,
  PlaybackExpired,
]);

export const PlaybackTransfer = Schema.Union([PlaybackOffered, PlaybackPending, PlaybackGranted]);

export const OnlinePlaybackPlayer = Schema.Struct({
  playerId: Uuid,
  name: Schema.String,
  trackTitle: Schema.NullOr(Schema.String),
  playing: Schema.Boolean,
});

export const PlaybackPlayerList = Schema.Struct({
  items: Schema.mutable(Schema.Array(OnlinePlaybackPlayer)),
});

export const RequestedPlaybackHandoff = Schema.Union([
  PlaybackPending,
  PlaybackGranted,
  PlaybackExpired,
]);

export const PlaybackOfferList = Schema.Struct({
  items: Schema.mutable(Schema.Array(PlaybackOffered)),
  total: Schema.Number,
  limit: Schema.Number,
  offset: Schema.Number,
});

export const PlaybackRemoteAction = Schema.Literals(["play", "pause", "next", "previous", "seek"]);

export const PlaybackRemoteCommandAck = Schema.Struct({
  accepted: Schema.Literal(true),
  offerId: Uuid,
  action: PlaybackRemoteAction,
});

export const SocialPeer = Schema.Struct({
  id: Uuid,
  displayName: Schema.String,
});

export const SocialInvitation = Schema.Struct({
  inviter: SocialPeer,
  expiresAt: Timestamp,
});

export const MyHostedRoom = Schema.Struct({
  kind: Schema.Literal("hosted"),
  roomId: Uuid,
  invitationId: Schema.NullOr(Uuid),
});

export const MyPendingRoomInvitation = Schema.Struct({
  kind: Schema.Literal("pending_invitation"),
  invitationId: Uuid,
  inviter: SocialPeer,
  expiresAt: Timestamp,
});

export const MyGuestRoom = Schema.Struct({
  kind: Schema.Literal("guest"),
  roomId: Uuid,
  invitationId: Uuid,
});

export const MyRooms = Schema.Struct({
  items: Schema.mutable(
    Schema.Array(Schema.Union([MyHostedRoom, MyPendingRoomInvitation, MyGuestRoom])),
  ),
  total: Schema.Number,
  limit: Schema.Number,
  offset: Schema.Number,
});

export const RoomCreated = Schema.Struct({
  roomId: Uuid,
  invitationId: Uuid,
  expiresAt: Timestamp,
});

export const RoomJoined = Schema.Struct({
  roomId: Uuid,
});

export const RoomQueueEntry = Schema.Struct({
  entryId: Uuid,
  trackId: Uuid,
});

export const Room = Schema.Struct({
  roomId: Uuid,
  host: SocialPeer,
  guest: Schema.NullOr(SocialPeer),
  queueVersion: Schema.Number,
  queue: Schema.mutable(Schema.Array(RoomQueueEntry)),
});

export const RoomQueueEdit = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("append"), trackId: Uuid }),
  Schema.Struct({
    kind: Schema.Literal("move"),
    entryId: Uuid,
    beforeEntryId: Schema.NullOr(Uuid),
  }),
  Schema.Struct({ kind: Schema.Literal("remove"), entryId: Uuid }),
  Schema.Struct({ kind: Schema.Literal("claim"), entryId: Uuid }),
]);

export const RoomQueueMutation = Schema.Struct({
  expectedVersion: Schema.Number,
  edit: RoomQueueEdit,
});

export const MySentTasteBlendInvitation = Schema.Struct({
  kind: Schema.Literal("pending_sent"),
  blendId: Uuid,
  expiresAt: Timestamp,
});

export const MyReceivedTasteBlendInvitation = Schema.Struct({
  kind: Schema.Literal("pending_received"),
  blendId: Uuid,
  inviter: SocialPeer,
  expiresAt: Timestamp,
});

export const MyActiveTasteBlend = Schema.Struct({
  kind: Schema.Literal("active"),
  blendId: Uuid,
  peer: SocialPeer,
});

export const MyTasteBlends = Schema.Struct({
  items: Schema.mutable(
    Schema.Array(
      Schema.Union([
        MySentTasteBlendInvitation,
        MyReceivedTasteBlendInvitation,
        MyActiveTasteBlend,
      ]),
    ),
  ),
  total: Schema.Number,
  limit: Schema.Number,
  offset: Schema.Number,
});

export const TasteBlendCreated = Schema.Struct({
  blendId: Uuid,
  expiresAt: Timestamp,
});

export const TasteBlendReady = Schema.Struct({
  state: Schema.Literal("ready"),
  basis: Schema.Literal("favorites"),
  scorePercent: Schema.Number,
  trackIds: Schema.mutable(Schema.Array(Uuid)),
});

export const TasteBlendInsufficientSignal = Schema.Struct({
  state: Schema.Literal("insufficient_signal"),
  basis: Schema.Literal("favorites"),
});

export const TasteBlendResult = Schema.Union([TasteBlendReady, TasteBlendInsufficientSignal]);

export const AlbumDetail = Schema.Struct({
  ...Album.fields,
  tracks: Schema.mutable(Schema.Array(Track)),
});

export const Playlist = Schema.Struct({
  id: Uuid,
  ownerId: Uuid,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  mode: PlaylistMode,
  rule: Schema.NullOr(Schema.String),
  frozen: Schema.Boolean,
  coverId: Schema.NullOr(Uuid),
  itemCount: Schema.Number,
  durationMs: Schema.Number,
  createdAt: Timestamp,
  updatedAt: Timestamp,
  sortHint: Schema.String,
  folderId: Schema.optionalKey(Schema.NullOr(Uuid)),
});

export const PlaylistFolder = Schema.Struct({
  id: Uuid,
  ownerId: Uuid,
  name: Schema.String,
  position: Schema.Number,
  playlistCount: Schema.Number,
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

export const PlaylistItem = Schema.Struct({
  trackId: Uuid,
  position: Schema.Number,
  origin: PlaylistItemOrigin,
  addedAt: Timestamp,
  addedBy: Schema.NullOr(Uuid),
});

export const PlaylistItemDetail = Schema.Struct({
  ...PlaylistItem.fields,
  track: Track,
});

export const PlaylistResolveResult = Schema.Struct({
  playlistId: Uuid,
  mode: PlaylistMode,
  items: Schema.mutable(Schema.Array(PlaylistItemDetail)),
  itemCount: Schema.Number,
  durationMs: Schema.Number,
});

export const SavedView = Schema.Struct({
  id: Uuid,
  ownerId: Uuid,
  name: Schema.String,
  query: Schema.String,
  sort: Schema.NullOr(Schema.String),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

const UnknownRecord = Schema.Record(Schema.String, Schema.Unknown);

export const Job = Schema.Struct({
  id: Uuid,
  kind: JobKind,
  state: JobState,
  progress: Schema.Number,
  message: Schema.NullOr(Schema.String),
  payload: Schema.NullOr(UnknownRecord),
  result: Schema.NullOr(UnknownRecord),
  createdAt: Timestamp,
  startedAt: Schema.NullOr(Timestamp),
  finishedAt: Schema.NullOr(Timestamp),
  errorCode: Schema.NullOr(Schema.String),
});

export const AcquisitionRequest = Schema.Struct({
  id: Uuid,
  requestedBy: Uuid,
  provider: AcquisitionProvider,
  providerId: Schema.String,
  query: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  artist: Schema.NullOr(Schema.String),
  album: Schema.NullOr(Schema.String),
  status: AcquisitionStatus,
  progress: Schema.Number,
  jobId: Schema.NullOr(Uuid),
  trackId: Schema.NullOr(Uuid),
  errorCode: Schema.NullOr(AcquisitionErrorCode),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

export const AcquisitionAccepted = Schema.Struct({
  requestId: Uuid,
  jobId: Uuid,
});

export const AcquisitionDuplicate = Schema.Struct({
  trackId: Uuid,
  errorCode: AcquisitionErrorCode,
});

export const AcquisitionCreateResponse = Schema.Union([AcquisitionAccepted, AcquisitionDuplicate]);

export const DiscoverResult = Schema.Struct({
  provider: AcquisitionProvider,
  providerId: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  album: Schema.NullOr(Schema.String),
  durationMs: Schema.Number,
  isrc: Schema.NullOr(Schema.String),
  year: Schema.NullOr(Schema.Number),
  coverUrl: Schema.NullOr(Schema.String),
  qualityHint: Schema.NullOr(Schema.String),
});

export const Play = Schema.Struct({
  id: Uuid,
  userId: Uuid,
  trackId: Uuid,
  playedAt: Timestamp,
  durationPlayedMs: Schema.Number,
  source: PlaySource,
  scrobbled: Schema.Boolean,
});

export const ImportStats = Schema.Struct({
  playlists: Schema.Number,
  tracks: Schema.Number,
  resolved: Schema.Number,
  skipped: Schema.Number,
});

export const UnresolvedTrack = Schema.Struct({
  title: Schema.String,
  artist: Schema.String,
  album: Schema.NullOr(Schema.String),
  reason: Schema.String,
});

export const ImportReport = Schema.Struct({
  id: Uuid,
  source: ImportSource,
  status: JobState,
  stats: ImportStats,
  reportId: Uuid,
  unresolved: Schema.mutable(Schema.Array(UnresolvedTrack)),
});

export const ImportAccepted = Schema.Struct({
  importId: Uuid,
  jobId: Uuid,
});

export const Health = Schema.Struct({
  status: HealthStatus,
  version: Schema.String,
  db: ComponentStatus,
  ffmpeg: ComponentStatus,
  cacheBytes: Schema.Number,
  libraryTracks: Schema.Number,
});

export const Version = Schema.Struct({
  version: Schema.String,
  commit: Schema.String,
  builtAt: Timestamp,
  contract: ContractVersion,
});

export const AuthStatus = Schema.Struct({
  setupRequired: Schema.Boolean,
  authenticated: Schema.Boolean,
  user: Schema.optionalKey(Schema.NullOr(User)),
});

export const Me = Schema.Struct({
  user: User,
  csrfToken: Schema.String,
});

export const LibraryStats = Schema.Struct({
  tracks: Schema.Number,
  missingTracks: Schema.Number,
  albums: Schema.Number,
  artists: Schema.Number,
  tags: Schema.Number,
  playlists: Schema.Number,
  totalBytes: Schema.Number,
  totalDurationMs: Schema.Number,
  lastScanAt: Schema.NullOr(Timestamp),
});

export const LibraryPaths = Schema.Struct({
  inboxDir: Schema.String,
  libraryDir: Schema.String,
  folders: Schema.mutable(
    Schema.Array(
      Schema.Struct({
        path: Schema.String,
        available: Schema.Boolean,
        missingTracks: Schema.Number,
      }),
    ),
  ),
  pinned: Schema.Struct({
    inboxDir: Schema.Boolean,
    libraryDir: Schema.Boolean,
    folders: Schema.Boolean,
  }),
});

export const FederationGrant = Schema.Struct({
  id: Uuid,
  name: Schema.String,
  createdAt: Timestamp,
  lastUsedAt: Schema.NullOr(Timestamp),
});

export const FederationGrantCreated = Schema.Struct({
  grant: FederationGrant,
  token: Schema.String,
});

export const FederationPeer = Schema.Struct({
  id: Uuid,
  name: Schema.String,
  url: Schema.String,
  status: Schema.Literals(["pending", "online", "offline", "unauthorized"]),
  tracks: Schema.Number,
  duplicates: Schema.Number,
  lastSeenAt: Schema.NullOr(Timestamp),
});

export const Federation = Schema.Struct({
  serverId: Uuid,
  grants: Schema.mutable(Schema.Array(FederationGrant)),
  peers: Schema.mutable(Schema.Array(FederationPeer)),
});

export const LibraryExport = Schema.Struct({
  version: Schema.Number,
  exportedAt: Timestamp,
  facets: Schema.mutable(Schema.Array(Schema.Unknown)),
  tags: Schema.mutable(Schema.Array(Schema.Unknown)),
  tracks: Schema.mutable(Schema.Array(Schema.Unknown)),
  assertions: Schema.mutable(Schema.Array(Schema.Unknown)),
  playlists: Schema.mutable(Schema.Array(Schema.Unknown)),
  views: Schema.mutable(Schema.Array(Schema.Unknown)),
});

export const BulkTagResult = Schema.Struct({
  updated: Schema.Number,
});

export const LastfmStart = Schema.Struct({
  url: Schema.String,
});

export const PluginAction = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
});

export const PluginTheme = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  colorScheme: Schema.Literals(["dark", "light"]),
  themeColor: Schema.optionalKey(Schema.String),
  tokens: Schema.Record(Schema.String, Schema.String),
  css: Schema.optionalKey(Schema.String),
});

export const PluginUiSlot = Schema.Struct({
  slot: Schema.Literals(["sidebar.footer", "player.badge", "home.banner", "settings.banner"]),
  title: Schema.String,
  body: Schema.optionalKey(Schema.String),
  badge: Schema.optionalKey(Schema.String),
  href: Schema.optionalKey(Schema.String),
  action: Schema.optionalKey(Schema.String),
  actionLabel: Schema.optionalKey(Schema.String),
});

export const PluginUi = Schema.Struct({
  css: Schema.optionalKey(Schema.String),
  slots: Schema.optionalKey(Schema.mutable(Schema.Array(PluginUiSlot))),
});

export const PluginInfo = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  description: Schema.String,
  enabled: Schema.Boolean,
  actions: Schema.mutable(Schema.Array(PluginAction)),
  themes: Schema.optionalKey(Schema.mutable(Schema.Array(PluginTheme))),
  ui: Schema.optionalKey(PluginUi),
});

export const PluginActionResult = Schema.Struct({
  ok: Schema.Boolean,
  result: Schema.optionalKey(Schema.Unknown),
});

export const ListOf = <Item extends Schema.Top>(item: Item) =>
  Schema.Struct({
    items: Schema.mutable(Schema.Array(item)),
    total: Schema.Number,
    limit: Schema.Number,
    offset: Schema.Number,
  });

export const UserList = ListOf(User);
export const ArtistList = ListOf(Artist);
export const AlbumList = ListOf(Album);
export const TrackList = ListOf(Track);
export const VideoList = ListOf(Video);
export const TagList = ListOf(Tag);
export const FacetList = ListOf(Facet);
export const AssertionViewList = ListOf(AssertionView);
export const PlaylistList = ListOf(Playlist);
export const PlaylistFolderList = ListOf(PlaylistFolder);
export const PlaylistItemList = ListOf(PlaylistItemDetail);
export const SavedViewList = ListOf(SavedView);
export const PluginList = ListOf(PluginInfo);
export const JobList = ListOf(Job);
export const AcquisitionRequestList = ListOf(AcquisitionRequest);
export const DiscoverResultList = ListOf(DiscoverResult);
export const PlayList = ListOf(Play);
export const ImportList = ListOf(ImportReport);

export const SearchTopResult = Schema.Struct({
  type: Schema.Literals(["track", "album", "artist", "tag"]),
  id: Uuid,
});

export const SearchResponse = Schema.Struct({
  query: Schema.String,
  topResult: Schema.NullOr(SearchTopResult),
  tracks: TrackList,
  albums: AlbumList,
  artists: ArtistList,
  tags: TagList,
});

export const SearchProviderName = Schema.Literals(["deezer", "musicbrainz", "discogs"]);

export const RemoteAcquisition = Schema.Struct({
  via: Schema.Literals(["streamrip", "lidarr"]),
  reference: Schema.String,
});

const remoteArtists = Schema.mutable(Schema.Array(Schema.String));

export const RemoteTrack = Schema.Struct({
  provider: SearchProviderName,
  providerId: Schema.String,
  title: Schema.String,
  artists: remoteArtists,
  album: Schema.NullOr(Schema.String),
  durationMs: Schema.NullOr(Schema.Number),
  isrc: Schema.NullOr(Schema.String),
  url: Schema.String,
  coverUrl: Schema.NullOr(Schema.String),
  ownedId: Schema.NullOr(Uuid),
  acquisition: Schema.NullOr(RemoteAcquisition),
});

export const RemoteAlbum = Schema.Struct({
  provider: SearchProviderName,
  providerId: Schema.String,
  title: Schema.String,
  artists: remoteArtists,
  year: Schema.NullOr(Schema.Number),
  releaseType: Schema.NullOr(Schema.String),
  trackCount: Schema.NullOr(Schema.Number),
  url: Schema.String,
  coverUrl: Schema.NullOr(Schema.String),
  ownedId: Schema.NullOr(Uuid),
  acquisition: Schema.NullOr(RemoteAcquisition),
});

export const RemoteArtist = Schema.Struct({
  provider: SearchProviderName,
  providerId: Schema.String,
  name: Schema.String,
  disambiguation: Schema.NullOr(Schema.String),
  url: Schema.String,
  imageUrl: Schema.NullOr(Schema.String),
  ownedId: Schema.NullOr(Uuid),
});

export const RemoteSearchResponse = Schema.Struct({
  query: Schema.String,
  provider: SearchProviderName,
  tracks: Schema.mutable(Schema.Array(RemoteTrack)),
  albums: Schema.mutable(Schema.Array(RemoteAlbum)),
  artists: Schema.mutable(Schema.Array(RemoteArtist)),
});

export const DiscogsDiscoverItem = Schema.Struct({
  id: Schema.String,
  type: Schema.Literals(["master", "release", "artist"]),
  title: Schema.String,
  artists: Schema.mutable(Schema.Array(Schema.String)),
  year: Schema.NullOr(Schema.Number),
  genres: Schema.mutable(Schema.Array(Schema.String)),
  styles: Schema.mutable(Schema.Array(Schema.String)),
  label: Schema.NullOr(Schema.String),
  format: Schema.NullOr(Schema.String),
  country: Schema.NullOr(Schema.String),
  coverUrl: Schema.NullOr(Schema.String),
  url: Schema.String,
  ownedId: Schema.NullOr(Uuid),
});

export const DiscogsDiscoverResponse = Schema.Struct({
  items: Schema.mutable(Schema.Array(DiscogsDiscoverItem)),
});

export const QueryResult = Schema.Struct({
  query: Schema.String,
  sort: Schema.String,
  items: Schema.mutable(Schema.Array(Track)),
  total: Schema.Number,
  limit: Schema.Number,
  offset: Schema.Number,
  special: Schema.optionalKey(Schema.mutable(Schema.Array(SpecialFilter))),
});

export const ProblemSnippet = Schema.Struct({
  code: Schema.String,
  detail: Schema.optionalKey(Schema.String),
});

export const CsrfEnvelope = Schema.Struct({
  csrfToken: Schema.String,
});

export const ListeningSummary = Schema.Struct({
  plays: Schema.Number,
  lastTitle: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
});

const WeeklyMixTrack = Schema.Struct({
  id: Uuid,
  title: Schema.String,
  artistNames: Schema.mutable(Schema.Array(Schema.String)),
  coverId: Schema.NullOr(Uuid),
  durationMs: Schema.Natural,
});

export const WeeklyMix = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("ready"),
    weekStart: Timestamp,
    items: Schema.mutable(
      Schema.Array(WeeklyMixTrack).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(30),
        Schema.makeFilter((items) => new Set(items.map((item) => item.id)).size === items.length, {
          expected: "distinct track IDs",
        }),
      ),
    ),
  }),
  Schema.Struct({
    state: Schema.Literal("empty"),
    weekStart: Timestamp,
    reason: Schema.Literals(["insufficient_signal", "no_candidate"]),
  }),
]);

const RecommendationSeed = Schema.Struct({
  trackId: Uuid,
  title: Schema.String,
});

const RecommendationItem = Schema.Struct({
  id: Uuid,
  title: Schema.String,
  artistNames: Schema.mutable(Schema.Array(Schema.String)),
  coverId: Schema.NullOr(Uuid),
  durationMs: Schema.Natural,
  basis: Schema.Literals(["collaborative_filtering", "similar_recording"]),
  seed: Schema.NullOr(RecommendationSeed),
});

export const Recommendations = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("ready"),
    sources: Schema.mutable(
      Schema.Array(Schema.Literals(["collaborative_filtering", "similar_recording"])).check(
        Schema.isMinLength(1),
      ),
    ),
    items: Schema.mutable(
      Schema.Array(RecommendationItem).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(50),
        Schema.makeFilter((items) => new Set(items.map((item) => item.id)).size === items.length, {
          expected: "distinct track IDs",
        }),
      ),
    ),
  }),
  Schema.Struct({
    state: Schema.Literal("empty"),
    reason: Schema.Literals(["no_signal", "no_local_match", "disabled"]),
  }),
]);

export const ArtistStats = Schema.Struct({
  albumCount: Schema.Number,
  trackCount: Schema.Number,
  durationMs: Schema.Number,
  playCount: Schema.Number,
  lastPlayedAt: Schema.NullOr(Timestamp),
});

export const ArtistDiscography = Schema.Struct({
  albums: Schema.mutable(Schema.Array(Album)),
  singlesAndEps: Schema.mutable(Schema.Array(Album)),
  compilations: Schema.mutable(Schema.Array(Album)),
  appearsOn: Schema.mutable(Schema.Array(Album)),
});

export const RelatedArtist = Schema.Struct({
  id: Uuid,
  name: Schema.String,
  imageId: Schema.NullOr(Uuid),
  sharedTagCount: Schema.Number,
  coListenDays: Schema.Number,
});

export const ArtistOverview = Schema.Struct({
  artist: Artist,
  followed: Schema.Boolean,
  stats: ArtistStats,
  topTracks: Schema.mutable(Schema.Array(Track)),
  discography: ArtistDiscography,
  relatedArtists: Schema.mutable(Schema.Array(RelatedArtist)),
});

export const LIDARR_FOLLOW_SYNCS = [
  "tracked",
  "not_configured",
  "not_found",
  "unavailable",
  "owner_required",
  "ambiguous",
] as const;
export const LidarrFollowSync = Schema.Literals(LIDARR_FOLLOW_SYNCS);

export const Annotation = Schema.Struct({
  targetType: Schema.Literals(["track", "album", "artist"]),
  targetId: Uuid,
  favorite: Schema.Boolean,
  rating: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))),
});

export const ArtistFollow = Schema.Struct({
  artistId: Uuid,
  followedAt: Timestamp,
  lidarr: LidarrFollowSync,
});

export const ArtistFollowItem = Schema.Struct({
  artist: Artist,
  followedAt: Timestamp,
});

export const ArtistFollowList = ListOf(ArtistFollowItem);

export const FollowedRelease = Schema.Struct({
  provider: AcquisitionProvider,
  providerId: Schema.String,
  title: Schema.String,
  releaseType: Schema.String,
  releaseDate: Schema.NullOr(ReleaseDate),
  upcoming: Schema.Boolean,
  artist: ArtistRef,
  owned: Schema.Boolean,
  albumId: Schema.NullOr(Uuid),
});

export const FollowedArtistStatus = Schema.Struct({
  artistId: Uuid,
  name: Schema.String,
  tracked: Schema.Boolean,
});

export const FollowedReleases = Schema.Struct({
  from: ReleaseDate,
  to: ReleaseDate,
  items: Schema.mutable(Schema.Array(FollowedRelease)),
  artists: Schema.mutable(Schema.Array(FollowedArtistStatus)),
});

type _OpenApiChecks = RequireAllTrue<
  [
    AssertCompatible<typeof User.Type, OpenApiSchemas["User"]>,
    AssertCompatible<typeof ScrobblingStatus.Type, OpenApiSchemas["ScrobblingStatus"]>,
    AssertCompatible<typeof ScrobbleRetryResult.Type, OpenApiSchemas["ScrobbleRetryResult"]>,
    AssertCompatible<typeof ScrobblerList.Type, OpenApiSchemas["ScrobblerList"]>,
    AssertCompatible<typeof AppearanceSettings.Type, OpenApiSchemas["AppearanceSettings"]>,
    AssertCompatible<typeof ArtistRef.Type, OpenApiSchemas["ArtistRef"]>,
    AssertCompatible<typeof Artist.Type, OpenApiSchemas["Artist"]>,
    AssertCompatible<typeof ArtistOverview.Type, OpenApiSchemas["ArtistOverview"]>,
    AssertCompatible<typeof Annotation.Type, OpenApiSchemas["Annotation"]>,
    AssertCompatible<typeof ArtistFollow.Type, OpenApiSchemas["ArtistFollow"]>,
    AssertCompatible<typeof ArtistFollowList.Type, OpenApiSchemas["ArtistFollowList"]>,
    AssertCompatible<typeof FollowedReleases.Type, OpenApiSchemas["FollowedReleases"]>,
    AssertCompatible<typeof Album.Type, OpenApiSchemas["Album"]>,
    AssertCompatible<typeof AlbumDetail.Type, OpenApiSchemas["AlbumDetail"]>,
    AssertCompatible<typeof WeeklyMix.Type, OpenApiSchemas["WeeklyMix"]>,
    AssertCompatible<typeof Recommendations.Type, OpenApiSchemas["Recommendations"]>,
    AssertCompatible<typeof Track.Type, OpenApiSchemas["Track"]>,
    AssertCompatible<typeof Video.Type, OpenApiSchemas["Video"]>,
    AssertCompatible<typeof TrackList.Type, OpenApiSchemas["TrackList"]>,
    AssertCompatible<typeof VideoList.Type, OpenApiSchemas["VideoList"]>,
    AssertCompatible<typeof Tag.Type, OpenApiSchemas["Tag"]>,
    AssertCompatible<typeof Facet.Type, OpenApiSchemas["Facet"]>,
    AssertCompatible<typeof AssertionView.Type, OpenApiSchemas["AssertionView"]>,
    AssertCompatible<typeof Playlist.Type, OpenApiSchemas["Playlist"]>,
    AssertCompatible<typeof PlaylistFolder.Type, OpenApiSchemas["PlaylistFolder"]>,
    AssertCompatible<typeof PlaylistItem.Type, OpenApiSchemas["PlaylistItem"]>,
    AssertCompatible<typeof PlaylistItemDetail.Type, OpenApiSchemas["PlaylistItemDetail"]>,
    AssertCompatible<typeof PlaylistResolveResult.Type, OpenApiSchemas["PlaylistResolveResult"]>,
    AssertCompatible<typeof SavedView.Type, OpenApiSchemas["SavedView"]>,
    AssertCompatible<typeof Job.Type, OpenApiSchemas["Job"]>,
    AssertCompatible<typeof AcquisitionRequest.Type, OpenApiSchemas["AcquisitionRequest"]>,
    AssertCompatible<typeof AcquisitionAccepted.Type, OpenApiSchemas["AcquisitionAccepted"]>,
    AssertCompatible<typeof AcquisitionDuplicate.Type, OpenApiSchemas["AcquisitionDuplicate"]>,
    AssertCompatible<typeof DiscoverResult.Type, OpenApiSchemas["DiscoverResult"]>,
    AssertCompatible<typeof Play.Type, OpenApiSchemas["Play"]>,
    AssertCompatible<typeof ImportReport.Type, OpenApiSchemas["ImportReport"]>,
    AssertCompatible<typeof ImportAccepted.Type, OpenApiSchemas["ImportAccepted"]>,
    AssertCompatible<typeof Health.Type, OpenApiSchemas["Health"]>,
    AssertCompatible<typeof Version.Type, OpenApiSchemas["Version"]>,
    AssertCompatible<typeof AuthStatus.Type, OpenApiSchemas["AuthStatus"]>,
    AssertCompatible<typeof Me.Type, OpenApiSchemas["Me"]>,
    AssertCompatible<typeof LibraryStats.Type, OpenApiSchemas["LibraryStats"]>,
    AssertCompatible<typeof LibraryPaths.Type, OpenApiSchemas["LibraryPaths"]>,
    AssertCompatible<typeof Federation.Type, OpenApiSchemas["Federation"]>,
    AssertCompatible<typeof FederationGrantCreated.Type, OpenApiSchemas["FederationGrantCreated"]>,
    AssertCompatible<typeof BulkTagResult.Type, OpenApiSchemas["BulkTagResult"]>,
    AssertCompatible<typeof LastfmStart.Type, OpenApiSchemas["LastfmStart"]>,
    AssertCompatible<typeof PluginInfo.Type, OpenApiSchemas["PluginInfo"]>,
    AssertCompatible<typeof PluginActionResult.Type, OpenApiSchemas["PluginActionResult"]>,
    AssertCompatible<typeof SearchResponse.Type, OpenApiSchemas["SearchResponse"]>,
    AssertCompatible<typeof RemoteSearchResponse.Type, OpenApiSchemas["RemoteSearchResponse"]>,
    AssertCompatible<typeof QueryResult.Type, OpenApiSchemas["QueryResult"]>,
    AssertCompatible<
      typeof PlaybackPlayerRegistration.Type,
      OpenApiSchemas["PlaybackPlayerRegistration"]
    >,
    AssertCompatible<typeof PlaybackSnapshot.Type, OpenApiSchemas["PlaybackSnapshot"]>,
    AssertCompatible<typeof PlaybackOffered.Type, OpenApiSchemas["PlaybackOffered"]>,
    AssertCompatible<typeof PlaybackPending.Type, OpenApiSchemas["PlaybackPending"]>,
    AssertCompatible<typeof PlaybackGranted.Type, OpenApiSchemas["PlaybackGranted"]>,
    AssertCompatible<typeof PlaybackExpired.Type, OpenApiSchemas["PlaybackExpired"]>,
    AssertCompatible<typeof PlaybackTransfer.Type, OpenApiSchemas["PlaybackTransfer"]>,
    AssertCompatible<typeof PlaybackPlayerList.Type, OpenApiSchemas["PlaybackPlayerList"]>,
    AssertCompatible<typeof PlaybackHandoff.Type, OpenApiSchemas["PlaybackHandoff"]>,
    AssertCompatible<
      typeof RequestedPlaybackHandoff.Type,
      OpenApiSchemas["RequestedPlaybackHandoff"]
    >,
    AssertCompatible<typeof PlaybackOfferList.Type, OpenApiSchemas["PlaybackOfferList"]>,
    AssertCompatible<
      typeof PlaybackRemoteCommandAck.Type,
      OpenApiSchemas["PlaybackRemoteCommandAck"]
    >,
    AssertCompatible<typeof SocialInvitation.Type, OpenApiSchemas["SocialInvitation"]>,
    AssertCompatible<typeof MyRooms.Type, OpenApiSchemas["MyRooms"]>,
    AssertCompatible<typeof RoomCreated.Type, OpenApiSchemas["RoomCreated"]>,
    AssertCompatible<typeof RoomJoined.Type, OpenApiSchemas["RoomJoined"]>,
    AssertCompatible<typeof Room.Type, OpenApiSchemas["Room"]>,
    AssertCompatible<typeof RoomQueueMutation.Type, OpenApiSchemas["RoomQueueMutation"]>,
    AssertCompatible<typeof MyTasteBlends.Type, OpenApiSchemas["MyTasteBlends"]>,
    AssertCompatible<typeof TasteBlendCreated.Type, OpenApiSchemas["TasteBlendCreated"]>,
    AssertCompatible<typeof TasteBlendResult.Type, OpenApiSchemas["TasteBlendResult"]>,
    AssertCompatible<typeof IntegrationsStatus.Type, OpenApiSchemas["IntegrationsStatus"]>,
    AssertCompatible<typeof DiscogsDiscoverItem.Type, OpenApiSchemas["DiscogsDiscoverItem"]>,
    AssertCompatible<
      typeof DiscogsDiscoverResponse.Type,
      OpenApiSchemas["DiscogsDiscoverResponse"]
    >,
  ]
>;
export type OpenApiSchemaProof = _OpenApiChecks;

export const LidarrProfile = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
});

export const IntegrationsStatus = Schema.Struct({
  lidarr: Schema.Struct({
    state: Schema.Literals(["unconfigured", "ok", "unreachable"]),
    url: Schema.NullOr(Schema.String),
    version: Schema.NullOr(Schema.String),
    rootFolder: Schema.NullOr(Schema.String),
    detail: Schema.NullOr(Schema.String),
    pinned: Schema.Boolean,
    qualityProfileId: Schema.Number,
    metadataProfileId: Schema.Number,
    qualityProfiles: Schema.mutable(Schema.Array(LidarrProfile)),
    metadataProfiles: Schema.mutable(Schema.Array(LidarrProfile)),
    profilesPinned: Schema.Boolean,
  }),
  lastfm: Schema.Struct({ configured: Schema.Boolean, pinned: Schema.Boolean }),
  discogs: Schema.Struct({ configured: Schema.Boolean, pinned: Schema.Boolean }),
  search: Schema.Struct({
    providers: Schema.mutable(Schema.Array(SearchProviderName)),
    musicbrainzContact: Schema.String,
    pinned: Schema.Boolean,
  }),
  listenbrainz: Schema.Struct({
    apiUrl: Schema.String,
    labsUrl: Schema.String,
    recommendationsEnabled: Schema.Boolean,
    pinned: Schema.Boolean,
  }),
  lyrics: Schema.Struct({
    online: Schema.Boolean,
    pinned: Schema.Boolean,
  }),
});

export const SubsonicSettings = Schema.Struct({
  configured: Schema.Boolean,
  username: Schema.String,
  restPath: Schema.Literal("/rest"),
  createdAt: Schema.NullOr(Timestamp),
});

export const SubsonicPassword = Schema.Struct({
  username: Schema.String,
  password: Schema.String,
  createdAt: Timestamp,
});
