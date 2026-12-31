
  export namespace Schemas {
    // <Schemas>
  export type RegisterPlaybackPlayerRequest = { name: string }
/**
 * Lowercase hyphenated UUIDv7. Opaque to clients; never a database integer.
 */
export type Uuid = string
export type PlaybackPlayerRegistration = {
  playerId: Uuid;
  /**
   * Secret base64url encoding of 32 random bytes without padding.
   */
  proof: string;
}
export type OnlinePlaybackPlayer = {
  playerId: Uuid;
  name: string;
  /**
   * Title of the track this player could hand off, or null.
   */
  trackTitle: (string | null);
  playing: boolean;
}
export type PlaybackPlayerList = { items: Array<OnlinePlaybackPlayer> }
export type PlaybackPresenceRequest = { trackId: (Uuid | null), playing: boolean }
export type StartPlaybackTransferRequest = { sourcePlayerId: Uuid, destinationPlayerId: Uuid }
/**
 * Version scoped to one offer. Compare it together with the offer ID.
 */
export type PlaybackControlVersion = number
/**
 * Track IDs in effective playback order. Repeated tracks are allowed. A currentIndex outside trackIds, a position beyond the selected track duration, or any unknown or missing track returns 422 invalid_playback_snapshot without changing the pending state. Only tracks available from the server can be transferred. The source may have played a cached copy. The destination resolves tracks with its own session.
 */
export type PlaybackSnapshot = {
  trackIds: Array<Uuid>;
  currentIndex: number;
  positionMs: number;
  /**
   * Whether the source was playing immediately before it stopped for handoff.
   */
  wasPlaying: boolean;
}
export type RequestPlaybackHandoffRequest = { controlVersion: PlaybackControlVersion }
export type ConfirmPlaybackHandoffRequest = { requestId: Uuid, controlVersion: PlaybackControlVersion, snapshot: PlaybackSnapshot }
/**
 * RFC 3339 UTC instant with a `Z` suffix, second precision.
 */
export type Timestamp = string
export type PlaybackOffered = { state: "offered", offerId: Uuid, sourcePlayerId: Uuid, sourceName: string, controlVersion: PlaybackControlVersion, expiresAt: Timestamp }
export type PlaybackOfferList = { items: Array<PlaybackOffered>, total: number, limit: number, offset: number }
export type PlaybackPending = { state: "pending", offerId: Uuid, sourcePlayerId: Uuid, destinationPlayerId: Uuid, destinationName: string, requestId: Uuid, controlVersion: PlaybackControlVersion, expiresAt: Timestamp }
export type PlaybackGranted = { state: "granted", offerId: Uuid, sourcePlayerId: Uuid, destinationPlayerId: Uuid, destinationName: string, requestId: Uuid, controlVersion: PlaybackControlVersion, snapshot: PlaybackSnapshot }
export type PlaybackExpired = { state: "expired", offerId: Uuid, controlVersion: PlaybackControlVersion, expiresAt: Timestamp }
export type PlaybackTransfer = (PlaybackOffered | PlaybackPending | PlaybackGranted)
export type RequestedPlaybackHandoff = (PlaybackPending | PlaybackGranted | PlaybackExpired)
export type PlaybackHandoff = (PlaybackOffered | PlaybackPending | PlaybackGranted | PlaybackExpired)
export type PlaybackRemoteAction = ("play" | "pause" | "next" | "previous" | "seek")
export type PlaybackRemoteCommandRequest = { action: PlaybackRemoteAction, positionMs?: (number | null) }
export type PlaybackRemoteCommandAck = { accepted: true, offerId: Uuid, action: PlaybackRemoteAction }
export type SocialRecipient = {
  /**
   * Username of an existing account, matched case-insensitively. Not a display name.
   */
  recipientUsername: string;
}
export type SocialPeer = { id: Uuid, displayName: string }
export type SocialInvitation = { inviter: SocialPeer, expiresAt: Timestamp }
export type MyHostedRoom = {
  kind: "hosted";
  roomId: Uuid;
  /**
   * Null when no pending invitation or accepted guest remains.
   */
  invitationId: (Uuid | null);
}
export type MyPendingRoomInvitation = { kind: "pending_invitation", invitationId: Uuid, inviter: SocialPeer, expiresAt: Timestamp }
export type MyGuestRoom = { kind: "guest", roomId: Uuid, invitationId: Uuid }
export type MyRooms = { items: Array<(MyHostedRoom | MyPendingRoomInvitation | MyGuestRoom)>, total: number, limit: number, offset: number }
export type RoomCreated = { roomId: Uuid, invitationId: Uuid, expiresAt: Timestamp }
export type RoomJoined = { roomId: Uuid }
/**
 * Per-room version of the upcoming queue. Membership edits do not change it.
 */
export type RoomQueueVersion = number
export type RoomQueueEntry = { entryId: Uuid, trackId: Uuid }
export type Room = {
  roomId: Uuid;
  host: SocialPeer;
  /**
   * The accepted guest, or null before acceptance or after departure.
   */
  guest: (SocialPeer | null);
  queueVersion: RoomQueueVersion;
  /**
   * Upcoming entries in play order. Entry IDs are unique. Track IDs can repeat.
   */
  queue: Array<RoomQueueEntry>;
}
export type RoomQueueAppend = { kind: "append", trackId: Uuid }
export type RoomQueueMove = {
  kind: "move";
  entryId: Uuid;
  /**
   * Place immediately before this other entry. Null means move to the end.
   */
  beforeEntryId: (Uuid | null);
}
export type RoomQueueRemove = { kind: "remove", entryId: Uuid }
/**
 * Host only. Remove the first upcoming entry right before the host starts it locally.
 */
export type RoomQueueClaim = { kind: "claim", entryId: Uuid }
export type RoomQueueMutation = { expectedVersion: RoomQueueVersion, edit: (RoomQueueAppend | RoomQueueMove | RoomQueueRemove | RoomQueueClaim) }
export type MySentTasteBlendInvitation = { kind: "pending_sent", blendId: Uuid, expiresAt: Timestamp }
export type MyReceivedTasteBlendInvitation = { kind: "pending_received", blendId: Uuid, inviter: SocialPeer, expiresAt: Timestamp }
export type MyActiveTasteBlend = { kind: "active", blendId: Uuid, peer: SocialPeer }
export type MyTasteBlends = { items: Array<(MySentTasteBlendInvitation | MyReceivedTasteBlendInvitation | MyActiveTasteBlend)>, total: number, limit: number, offset: number }
export type TasteBlendCreated = { blendId: Uuid, expiresAt: Timestamp }
export type TasteBlendReady = { state: "ready", basis: "favorites", scorePercent: number, trackIds: Array<Uuid> }
export type TasteBlendInsufficientSignal = { state: "insufficient_signal", basis: "favorites" }
export type TasteBlendResult = (TasteBlendReady | TasteBlendInsufficientSignal)
/**
 * Release date known to the day, the month or the year only.
 */
export type PartialReleaseDate = string
/**
 * Calendar release date, RFC 3339 full-date.
 */
export type ReleaseDate = string
/**
 * Assertion value. String for enum, text and date facets (dates as full-date strings), number for numeric facets such as energie and bpm, null for valueless tags.
 */
export type TagValue = (string | number | null)
export type UserRole = ("owner" | "member")
export type FacetName = ("genre" | "mood" | "contexte" | "energie" | "langue" | "epoque" | "version" | "bpm" | "custom")
/**
 * Exact `version` facet vocabulary from domain §6.
 */
export type VersionFacet = ("original" | "remix" | "live" | "edit" | "sped-up" | "slowed" | "instrumental" | "acapella" | "extended")
/**
 * Exact `special:` vocabulary from domain §4; exposed through `QueryResult.special` for client builders and validators.
 */
export type SpecialFilter = ("untagged" | "explicit" | "favorite" | "missing")
export type TagValueType = ("enum" | "number" | "date" | "text")
/**
 * Provenance of an assertion. Client writes are always forced to manual.
 */
export type TagSource = ("manual" | "auto" | "import")
export type TargetType = ("track" | "album" | "artist")
export type PlaylistMode = ("manual" | "auto" | "hybrid")
/**
 * Manual order entry, forced pin, or forced exclusion. Pins and exclusions only exist in auto and hybrid modes.
 */
export type PlaylistItemOrigin = ("manual" | "pin" | "exclusion")
export type JobKind = ("scan" | "acquire" | "import" | "transcode" | "backfill")
export type JobState = ("queued" | "running" | "succeeded" | "failed" | "canceled")
/**
 * Remote acquisition providers plus the filesystem-backed `local` provider used for development and tests, and `lidarr` which delegates acquisition to a Lidarr instance.
 */
export type AcquisitionProvider = ("qobuz" | "deezer" | "youtube" | "local" | "lidarr")
export type AcquisitionStatus = ("queued" | "resolving" | "downloading" | "importing" | "done" | "failed" | "canceled")
export type AcquisitionErrorCode = ("provider_unavailable" | "not_found" | "quality_rejected" | "duplicate" | "import_failed" | "canceled")
export type ReleaseType = ("album" | "single" | "ep" | "compilation" | "soundtrack" | "live")
export type TrackFormat = ("flac" | "m4a" | "mp3" | "opus" | "ogg" | "wav")
export type VideoFormat = ("mp4" | "webm" | "mkv" | "mov" | "m4v")
export type PlaySource = ("web" | "pwa" | "api")
/**
 * Owner kind of a cover reference. Tracks reuse their album cover and have no own cover id.
 */
export type CoverKind = ("album" | "artist" | "playlist")
export type HealthStatus = ("ok" | "degraded")
export type ComponentStatus = ("ok" | "degraded" | "unavailable")
export type ImportSource = "ytmusic"
export type ContractVersion = "v1"
export type ErrorDetail = {
  /**
   * Optional request path or field name.
   */
  field?: string;
  code: string;
  detail: string;
}
/**
 * Field-level details for a failed request, attached as `Problem.errors`.
 */
export type Errors = Array<ErrorDetail>
/**
 * RFC 9457 problem details. `code` is stable and tested. `errors` and `position` are optional extensions: bulk operations fill `errors`, `invalid_query` fills `position` with the zero-based character index.
 */
export type Problem = {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  errors?: Errors;
  /**
   * Zero-based character index of the first invalid token, for `invalid_query`.
   */
  position?: number;
}
/**
 * Safe per-user scrobbling state. Tokens and provider secrets are never included.
 */
export type ScrobblingStatus = {
  /**
   * Master switch for outbound scrobbling for this user.
   */
  enabled?: boolean;
  lastfmConnected: boolean;
  lastfmUsername?: (string | null);
  listenbrainzConnected: boolean;
  listenbrainzUsername?: (string | null);
  /**
   * Plays recorded with `scrobbled=false` awaiting delivery.
   */
  pendingScrobbles?: number;
  lastDeliveredAt?: (Timestamp | null);
  /**
   * Most recent delivery error among pending scrobbles, or null.
   */
  lastError?: (string | null);
}
export type User = {
  id: Uuid;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: Timestamp;
  /**
   * Last authenticated request; null when never seen.
   */
  lastSeenAt?: (Timestamp | null);
  scrobbling: ScrobblingStatus;
}
/**
 * Theme id, such as `nord` or `plugin:<pluginId>:<themeId>`; null when the account has not picked one.
 */
export type AppearanceTheme = (string | null)
/**
 * Interface language; null when the account has not picked one.
 */
export type AppearanceLocale = (("fr" | "en") | null)
export type AppearanceSettings = { theme: AppearanceTheme, locale: AppearanceLocale }
export type AppearanceUpdate = Partial<{ theme: AppearanceTheme, locale: AppearanceLocale }>
/**
 * Outcome of an immediate scrobble delivery pass.
 */
export type ScrobbleRetryResult = { delivered: number, failed: number }
/**
 * A scrobble service added by a plugin and the current user's connection to it.
 */
export type Scrobbler = {
  pluginId: string;
  scrobblerId: string;
  name: string;
  description: string;
  /**
   * Credentials the service asks for.
   */
  fields: Array<("username" | "password" | "token")>;
  /**
   * True when the owner must give the address of the service.
   */
  selfHosted: boolean;
  /**
   * Address used by this connection, else the owner's; null when none is set.
   */
  address: (string | null);
  /**
   * False when the plugin is no longer installed.
   */
  available: boolean;
  connected: boolean;
  username: (string | null);
  pendingScrobbles: number;
  /**
   * Most recent delivery error among pending scrobbles for this service, or null.
   */
  lastError?: (string | null);
}
export type ScrobblerList = { items: Array<Scrobbler> }
export type ScrobblerConnect = Partial<{ address: string, username: string, password: string, token: string }>
/**
 * Lightweight artist credit embedded in albums and tracks.
 */
export type ArtistRef = {
  id: Uuid;
  name: string;
  /**
   * Free-form credit role such as `main` or `featured`; null when unspecified.
   */
  role?: (string | null);
}
export type Artist = { id: Uuid, name: string, sortName: string, mbid: (string | null), imageId: (Uuid | null), trackCount: number, albumCount: number, addedAt: Timestamp }
/**
 * Library totals for one artist; `playCount` and `lastPlayedAt` are the current account's.
 */
export type ArtistStats = { albumCount: number, trackCount: number, durationMs: number, playCount: number, lastPlayedAt: (Timestamp | null) }
export type Album = {
  id: Uuid;
  title: string;
  sortTitle: string;
  year: (number | null);
  releaseDate: (ReleaseDate | null);
  releaseType: ReleaseType;
  mbid: (string | null);
  coverId: (Uuid | null);
  /**
   * Computed from the album tracks.
   */
  trackCount: number;
  /**
   * Computed sum of track durations.
   */
  durationMs: number;
  addedAt: Timestamp;
  artists: Array<ArtistRef>;
}
/**
 * `albums` holds release types album, live and soundtrack; `singlesAndEps` single and ep; `compilations` compilation. `appearsOn` holds albums that credit the artist on a track only. Each group is ordered by year, release date, title and id, newest first.
 */
export type ArtistDiscography = { albums: Array<Album>, singlesAndEps: Array<Album>, compilations: Array<Album>, appearsOn: Array<Album> }
/**
 * Artist close to another one in the local library. `sharedTagCount` counts distinct visible tags shared by both artists, their credited albums and tracks. `coListenDays` counts UTC days on which the current account played both artists.
 */
export type RelatedArtist = { id: Uuid, name: string, imageId: (Uuid | null), sharedTagCount: number, coListenDays: number }
export type Tag = {
  id: Uuid;
  facet: FacetName;
  /**
   * Unique within the facet.
   */
  slug: string;
  /**
   * Not unique; parents disambiguate.
   */
  name: string;
  color: (string | null);
  hidden: boolean;
  valueType: TagValueType;
  /**
   * Parent tag ids; multi-parent inheritance.
   */
  parents: Array<Uuid>;
  aliases: Array<string>;
  createdAt: Timestamp;
}
/**
 * Target an inherited assertion comes from.
 */
export type AssertionVia = { type: TargetType, id: Uuid }
/**
 * Read form of an assertion with resolution metadata.
 */
export type AssertionView = {
  tag: Tag;
  value: TagValue;
  source: TagSource;
  /**
   * True when the assertion comes from the album or an artist and is resolved at read time.
   */
  inherited: boolean;
  /**
   * Source target when `inherited` is true; null for direct assertions.
   */
  via: (AssertionVia | null);
}
export type Track = {
  id: Uuid;
  title: string;
  albumId: Uuid;
  albumTitle: string;
  /**
   * Cover blob of the album, or null when the album has no artwork.
   */
  coverId: (string | null);
  artists: Array<ArtistRef>;
  trackNo: (number | null);
  discNo: (number | null);
  durationMs: number;
  addedAt: Timestamp;
  releaseDate: (ReleaseDate | null);
  isrc: (string | null);
  mbid: (string | null);
  /**
   * Absolute server path in the managed tree. Informational only.
   */
  path: string;
  format: TrackFormat;
  /**
   * Bits per second of the stored file.
   */
  bitRate: (number | null);
  sampleRate: (number | null);
  channels: (number | null);
  /**
   * Integrated EBU R128 loudness in LUFS, measured during scan.
   */
  loudnessLufs?: (number | null);
  /**
   * EBU R128 true peak in dBFS, measured during scan.
   */
  loudnessPeakDb?: (number | null);
  sizeBytes: number;
  explicit: boolean;
  /**
   * Whether the requesting user marked this track as a favorite.
   */
  favorite: boolean;
  /**
   * Effective play count for the requesting user.
   */
  playCount: number;
  lastPlayedAt: (Timestamp | null);
  /**
   * Effective assertions with provenance, inheritance resolved at read time.
   */
  tags: Array<AssertionView>;
  /**
   * Computed effective version facet (track beats album beats artist); null when untagged.
   */
  version?: (VersionFacet | null);
}
export type ArtistOverview = {
  artist: Artist;
  /**
   * Whether the current account follows the artist.
   */
  followed: boolean;
  stats: ArtistStats;
  /**
   * Up to 10 available tracks most played by the current account; empty without plays.
   */
  topTracks: Array<Track>;
  discography: ArtistDiscography;
  relatedArtists: Array<RelatedArtist>;
}
/**
 * Lidarr outcome of a follow. `tracked`: the artist is in Lidarr. `not_configured`: Lidarr is not configured. `not_found`: Lidarr knows no matching artist. `unavailable`: Lidarr failed or did not answer. `owner_required`: only the owner changes Lidarr. `ambiguous`: several Lidarr artists carry the artist's name, so none is added or tracked.
 */
export type LidarrFollowSync = ("tracked" | "not_configured" | "not_found" | "unavailable" | "owner_required" | "ambiguous")
export type AnnotationTargetType_schemas = ("track" | "album" | "artist")
export type Rating = (number | null)
export type Annotation = { targetType: AnnotationTargetType_schemas, targetId: Uuid, favorite: boolean, rating: Rating }
export type AnnotationChange = Partial<{ favorite: boolean, rating: Rating }>
export type ArtistFollow = { artistId: Uuid, followedAt: Timestamp, lidarr: LidarrFollowSync }
export type ArtistFollowItem = { artist: Artist, followedAt: Timestamp }
export type ArtistFollowList = { items: Array<ArtistFollowItem>, total: number, limit: number, offset: number }
/**
 * One release of a followed artist. `providerId` is the MusicBrainz release group id, which is also the Lidarr foreign album id accepted by `POST /acquisition/requests`. `owned` is true when a library album has this MBID, or the same title and credits the followed artist; `albumId` then names it.
 */
export type FollowedRelease = {
  /**
   * Source of this entry.
   */
  provider: ("lidarr" | "musicbrainz");
  providerId: string;
  title: string;
  /**
   * Release type in lower case, such as `album`, `single` or `ep`.
   */
  releaseType: string;
  releaseDate: (PartialReleaseDate | null);
  /**
   * True when the release date is after today (UTC). A date known by its current month or year only is not upcoming.
   */
  upcoming: boolean;
  artist: ArtistRef;
  owned: boolean;
  albumId: (Uuid | null);
  /**
   * True when Lidarr is configured and the release is not owned.
   */
  requestable: boolean;
  /**
   * MusicBrainz page of the release group.
   */
  url: string;
}
export type FollowedArtistStatus = {
  artistId: Uuid;
  name: string;
  /**
   * Whether a source knows this followed artist. `pending`: MusicBrainz has not been read yet. `ambiguous`: several artists share the name and nothing tells them apart. Only a `tracked` artist is certain to have its releases listed.
   */
  state: ("tracked" | "pending" | "ambiguous" | "not_found");
}
export type FollowedReleases = { from: ReleaseDate, to: ReleaseDate, items: Array<FollowedRelease>, artists: Array<FollowedArtistStatus> }
/**
 * Album with its tracks, ordered by disc number then track number.
 */
export type AlbumDetail = (Album & { tracks: Array<Track> })
export type WeeklyMixTrack = { id: Uuid, title: string, artistNames: Array<string>, coverId: (string | null), durationMs: number }
export type WeeklyMixReady = {
  state: "ready";
  weekStart: Timestamp;
  /**
   * Ordered for playback; track IDs do not repeat.
   */
  items: Array<WeeklyMixTrack>;
}
export type WeeklyMixEmpty = { state: "empty", weekStart: Timestamp, reason: ("insufficient_signal" | "no_candidate") }
export type WeeklyMix = (WeeklyMixReady | WeeklyMixEmpty)
/**
 * `collaborative_filtering` is the linked ListenBrainz account's own recommendation set; `similar_recording` is a ListenBrainz Labs similarity seeded by a track the account plays.
 */
export type RecommendationSource = ("collaborative_filtering" | "similar_recording")
export type RecommendationSeed = { trackId: Uuid, title: string }
export type RecommendationItem = {
  id: Uuid;
  title: string;
  artistNames: Array<string>;
  coverId: (string | null);
  durationMs: number;
  basis: RecommendationSource;
  /**
   * Track that seeded a similarity, `null` for collaborative filtering.
   */
  seed: (null | RecommendationSeed);
}
export type RecommendationsReady = {
  state: "ready";
  /**
   * Sources that answered and took part in this selection.
   */
  sources: Array<RecommendationSource>;
  /**
   * Ordered best first: collaborative filtering, then similar recordings. Track IDs do not repeat and scores are deliberately absent.
   */
  items: Array<RecommendationItem>;
}
export type RecommendationsEmpty = {
  state: "empty";
  /**
   * `no_signal` when no source could be seeded, `no_local_match` when sources answered but nothing matched the library, `disabled` when the server turned recommendations off.
   */
  reason: ("no_signal" | "no_local_match" | "disabled");
}
export type Recommendations = (RecommendationsReady | RecommendationsEmpty)
export type Video = {
  id: Uuid;
  title: string;
  durationMs: number;
  width: number;
  height: number;
  format: VideoFormat;
  sizeBytes: number;
  addedAt: Timestamp;
  /**
   * Server-managed path of the original clip. Informational only.
   */
  path: string;
}
export type LyricLine = { timeMs: (number | null), text: string }
export type TrackLyrics = { trackId: Uuid, source: ("local" | "lrclib" | "none"), synced: boolean, lines: Array<LyricLine>, plain: (string | null), attribution: (string | null) }
export type ShareTargetType = ("track" | "album" | "playlist")
export type CreateShareLinkRequest = { targetType: ShareTargetType, targetId: Uuid, expiresInDays?: (number | null) }
export type ShareLink = { id: Uuid, token: string, targetType: ShareTargetType, targetId: Uuid, path: string, createdAt: Timestamp, expiresAt: (Timestamp | null) }
export type ShareLinkList = { items: Array<ShareLink> }
export type PublicShareTrack = { title: string, artists: string, durationMs: number }
export type PublicShare = { token: string, targetType: ShareTargetType, title: string, subtitle: string, description: string, tracks: Array<PublicShareTrack>, createdAt: Timestamp, expiresAt: (Timestamp | null) }
export type TagGraphNode = { id: Uuid, facet: FacetName, slug: string, name: string, color: (string | null), hidden: boolean, trackCount: number }
export type TagParentEdge = { childId: Uuid, parentId: Uuid }
export type TagCooccurrenceEdge = { sourceId: Uuid, targetId: Uuid, weight: number }
export type TagGraph = { nodes: Array<TagGraphNode>, parentEdges: Array<TagParentEdge>, cooccurrenceEdges: Array<TagCooccurrenceEdge> }
export type FacetValue = { value: string, count: number, tagId?: (Uuid | null) }
/**
 * Computed description of one typed facet column.
 */
export type Facet = {
  name: FacetName;
  valueType: TagValueType;
  /**
   * Multi-valued facets union their assertions; scalar facets take the most specific source.
   */
  multiValued: boolean;
  tagCount: number;
  values?: Array<FacetValue>;
}
/**
 * Client-supplied assertion. `source` is forced to manual and `confidence` to 1 by the server; `auto` and `import` are server-only.
 */
export type AssertionInput = { tagId: Uuid, value?: TagValue }
export type Playlist = {
  id: Uuid;
  ownerId: Uuid;
  name: string;
  description: (string | null);
  mode: PlaylistMode;
  /**
   * DSL rule; null for manual playlists, required for auto and hybrid.
   */
  rule: (string | null);
  /**
   * True once a freeze materialized the playlist into manual mode.
   */
  frozen: boolean;
  coverId: (Uuid | null);
  /**
   * Computed resolved item count; never written by clients.
   */
  itemCount: number;
  /**
   * Computed sum of resolved track durations.
   */
  durationMs: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /**
   * Persisted ordering hint; `manual` keeps stored positions, a sort expression such as `-addedAt` orders auto and hybrid resolution.
   */
  sortHint: string;
  /**
   * Folder holding the playlist, or null at the root. Always sent by servers implementing 1.3.0.
   */
  folderId?: (Uuid | null);
}
export type PlaylistFolder = {
  id: Uuid;
  ownerId: Uuid;
  name: string;
  /**
   * Ordering key among the owner's folders; ties fall back to `createdAt` then `id`.
   */
  position: number;
  /**
   * Computed number of playlists in the folder.
   */
  playlistCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export type PlaylistItem = {
  trackId: Uuid;
  /**
   * Real-valued ordering position inside the playlist.
   */
  position: number;
  origin: PlaylistItemOrigin;
  addedAt: Timestamp;
  addedBy: (Uuid | null);
}
/**
 * Resolved playlist item with its track.
 */
export type PlaylistItemDetail = (PlaylistItem & { track: Track })
/**
 * New item. Origin defaults to manual; pins and exclusions are accepted only in auto and hybrid modes.
 */
export type PlaylistItemInput = {
  trackId: Uuid;
  /**
   * Real-valued position; appended at the end when omitted.
   */
  position?: number;
  origin?: PlaylistItemOrigin;
}
export type PlaylistResolveResult = { playlistId: Uuid, mode: PlaylistMode, items: Array<PlaylistItemDetail>, itemCount: number, durationMs: number }
export type SavedView = {
  id: Uuid;
  ownerId: Uuid;
  name: string;
  /**
   * Canonical textual DSL from domain §4.
   */
  query: string;
  /**
   * Optional default sort for the view, such as `-addedAt`.
   */
  sort: (string | null);
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export type Job = {
  id: Uuid;
  kind: JobKind;
  state: JobState;
  progress: number;
  message: (string | null);
  /**
   * Job-specific input, free-form JSON.
   */
  payload: (Record<string, unknown> | null);
  /**
   * Job-specific output, free-form JSON.
   */
  result: (Record<string, unknown> | null);
  createdAt: Timestamp;
  startedAt: (Timestamp | null);
  finishedAt: (Timestamp | null);
  /**
   * Stable failure code when `state` is failed.
   */
  errorCode: (string | null);
}
export type AcquisitionRequest = {
  id: Uuid;
  requestedBy: Uuid;
  provider: AcquisitionProvider;
  providerId: string;
  /**
   * Original free-text query when the user did not pick an exact remote result.
   */
  query: (string | null);
  title: (string | null);
  artist: (string | null);
  album: (string | null);
  status: AcquisitionStatus;
  progress: number;
  jobId: (Uuid | null);
  /**
   * Set when `status` is done and the import produced a library track.
   */
  trackId: (Uuid | null);
  errorCode: (AcquisitionErrorCode | null);
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
export type AcquisitionCreateRequest = {
  provider: AcquisitionProvider;
  /**
   * Provider-specific track id from `GET /discover/search`.
   */
  providerId: string;
  /**
   * Optional original query for diagnostics.
   */
  query?: (string | null);
}
/**
 * Accepted acquisition request with its queued job.
 */
export type AcquisitionAccepted = { requestId: Uuid, jobId: Uuid }
/**
 * Deduplicated acquisition; the track already exists and no job was created.
 */
export type AcquisitionDuplicate = { trackId: Uuid, errorCode: AcquisitionErrorCode }
export type DiscoverResult = {
  provider: AcquisitionProvider;
  providerId: string;
  title: string;
  artist: string;
  album: (string | null);
  durationMs: number;
  isrc: (string | null);
  year: (number | null);
  coverUrl: (string | null);
  /**
   * Provider quality summary such as `flac 16/44.1`.
   */
  qualityHint: (string | null);
}
/**
 * Metadata for a derived cover image. The image bytes are served by the same path without `Accept: application/json`.
 */
export type Cover = { id: Uuid, kind: CoverKind, mimeType: string, width: number, height: number, sizeBytes: number, etag: string }
/**
 * Ephemeral remote cache entry; never part of the library.
 */
export type CacheEntry = {
  id: Uuid;
  provider: AcquisitionProvider;
  providerId: string;
  path: string;
  sizeBytes: number;
  lastAccessedAt: Timestamp;
  /**
   * Cache expiry; null when the entry has no fixed expiry.
   */
  expiresAt: (Timestamp | null);
}
export type Play = {
  id: Uuid;
  userId: Uuid;
  trackId: Uuid;
  playedAt: Timestamp;
  durationPlayedMs: number;
  source: PlaySource;
  /**
   * True once Last.fm or ListenBrainz delivery succeeded.
   */
  scrobbled: boolean;
}
export type ImportStats = { playlists: number, tracks: number, resolved: number, skipped: number }
export type UnresolvedTrack = {
  title: string;
  artist: string;
  album: (string | null);
  /**
   * Free-form resolution failure reason, for example `not_found` or `ambiguous_match`.
   */
  reason: string;
}
export type ImportReport = { id: Uuid, source: ImportSource, status: JobState, stats: ImportStats, reportId: Uuid, unresolved: Array<UnresolvedTrack> }
/**
 * Captured ytmusicapi headers or a Takeout path. Both are optional when the server has a configured source; sending both answers 400.
 */
export type ImportRequest = Partial<{
  /**
   * Captured ytmusicapi HTTP headers, write-only.
   */
  headers: Record<string, string>;
  /**
   * Server-side path to a YouTube Music Takeout export.
   */
  takeoutPath: string;
}>
export type ImportAccepted = { importId: Uuid, jobId: Uuid }
export type Health = {
  status: HealthStatus;
  version: string;
  db: ComponentStatus;
  ffmpeg: ComponentStatus;
  /**
   * Current ephemeral cache size in bytes.
   */
  cacheBytes: number;
  libraryTracks: number;
}
export type Version = { version: string, commit: string, builtAt: Timestamp, contract: ContractVersion }
export type AuthStatus = {
  /**
   * True until the first owner account exists.
   */
  setupRequired: boolean;
  authenticated: boolean;
  /**
   * Current user when the session cookie is valid.
   */
  user?: (User | null);
}
/**
 * Current account. `csrfToken` is required via `X-Sonar-CSRF` on every mutation made with the session cookie, and null when the caller used a bearer token.
 */
export type Me = { user: User, csrfToken: (string | null) }
export type LoginRequest = { username: string, password: string }
/**
 * First owner account. `username` must not start or end with whitespace (422).
 */
export type SetupRequest = { username: string, password: string, displayName?: string }
/**
 * New member account. Same username and password rules as setup, including no leading or trailing whitespace in `username`.
 */
export type CreateUserRequest = { username: string, password: string, displayName?: string }
/**
 * Owner edit of a member. `password` resets it and revokes the member sessions and Subsonic password.
 */
export type UpdateUserRequest = Partial<{ displayName: string, password: string }>
/**
 * Partial profile update. Changing the password requires `currentPassword`.
 */
export type UpdateMeRequest = Partial<{ displayName: string, currentPassword: string, newPassword: string }>
export type LibraryFolder = {
  path: string;
  /**
   * Whether the folder exists and can be read right now.
   */
  available: boolean;
  /**
   * Tracks under this folder hidden because their file was not found at the last scan.
   */
  missingTracks: number;
}
export type LibraryPaths = {
  /**
   * Absolute folder where downloads arrive before the scan files them.
   */
  inboxDir: string;
  /**
   * Absolute root of the managed tree the scan files inbox tracks into.
   */
  libraryDir: string;
  /**
   * Folders indexed in place, never written to.
   */
  folders: Array<LibraryFolder>;
  /**
   * Fields set by an environment variable and locked.
   */
  pinned: { inboxDir: boolean, libraryDir: boolean, folders: boolean };
}
export type FederationGrant = { id: Uuid, name: string, createdAt: string, lastUsedAt: (string | null) }
export type FederationPeer = {
  id: Uuid;
  name: string;
  url: string;
  /**
   * `pending` until the first import ends; `unauthorized` when the other server refuses the token.
   */
  status: ("pending" | "online" | "offline" | "unauthorized");
  /**
   * Tracks in its last known catalogue, duplicates included.
   */
  tracks: number;
  /**
   * Tracks hidden because the same file is available elsewhere.
   */
  duplicates: number;
  lastSeenAt: (string | null);
}
export type Federation = { serverId: Uuid, grants: Array<FederationGrant>, peers: Array<FederationPeer> }
export type FederationGrantCreate = { name: string }
export type FederationGrantCreated = {
  grant: FederationGrant;
  /**
   * Shown once.
   */
  token: string;
}
export type FederationPeerCreate = { name: string, url: string, token: string }
export type FederationAlbum = { title: string, artist: string, coverId: (Uuid | null) }
export type FederationTrack = {
  id: Uuid;
  title: string;
  /**
   * Names in credit order, the primary artist first.
   */
  artists: Array<string>;
  album: (FederationAlbum | null);
  trackNo: (number | null);
  discNo: (number | null);
  durationMs: number;
  format: ("flac" | "m4a" | "mp3" | "opus" | "ogg" | "wav");
  bitRate: (number | null);
  sampleRate: (number | null);
  channels: (number | null);
  sizeBytes: (number | null);
  contentHash: (string | null);
  explicit: boolean;
  releaseDate: (string | null);
  loudnessLufs: (number | null);
  loudnessPeakDb: (number | null);
}
export type FederationCatalog = { serverId: Uuid, revision: string, items: Array<FederationTrack>, nextCursor: (Uuid | null) }
export type LibraryPathsUpdate = Partial<{ inboxDir: string, libraryDir: string, folders: Array<string> }>
/**
 * Optional scan scope; the whole library is scanned incrementally when empty.
 */
export type ScanRequest = Partial<{
  /**
   * Inbox-relative paths to scan; the full configured inbox when omitted.
   */
  paths: Array<string>;
  /**
   * Ignore scan caches and re-read every file.
   */
  full: boolean;
}>
export type LibraryExport = { version: number, exportedAt: Timestamp, facets: Array<Record<string, unknown>>, tags: Array<Record<string, unknown>>, tracks: Array<Record<string, unknown>>, assertions: Array<Record<string, unknown>>, playlists: Array<Record<string, unknown>>, views: Array<Record<string, unknown>> }
export type LibraryStats = {
  tracks: number;
  /**
   * Tracks hidden from every list because their file was not found at the last scan, typically on a disconnected disk. They come back once a scan finds the file again.
   */
  missingTracks: number;
  albums: number;
  artists: number;
  tags: number;
  /**
   * Playlists owned by the current account. Other accounts' playlists are never counted.
   */
  playlists: number;
  totalBytes: number;
  totalDurationMs: number;
  /**
   * Completion time of the last successful scan; null before the first scan.
   */
  lastScanAt: (Timestamp | null);
}
export type SearchTopResult = { type: ("track" | "album" | "artist" | "tag"), id: Uuid }
/**
 * Shared list envelope. Every list response answers `{items, total, limit, offset}` where `total` counts the filtered result, `limit` defaults to 50 and never exceeds 200.
 */
export type List = { items: Array<unknown>, total: number, limit: number, offset: number }
export type TrackList = (List & { items: Array<Track> })
export type AlbumList = (List & { items: Array<Album> })
export type ArtistList = (List & { items: Array<Artist> })
export type TagList = (List & { items: Array<Tag> })
/**
 * One paginated sub-list per type. `limit` and `offset` apply to each sub-list. Without `sort`, each sub-list is ranked by full-text relevance.
 */
export type SearchResponse = {
  query: string;
  /**
   * Best match: an artist whose name equals the query, else an album whose title equals it, else the first track, album, artist or tag. Null when nothing matches.
   */
  topResult: (SearchTopResult | null);
  tracks: TrackList;
  albums: AlbumList;
  artists: ArtistList;
  tags: TagList;
}
/**
 * Third-party catalogue searched by `GET /search/remote`.
 */
export type SearchProviderName = ("deezer" | "musicbrainz" | "discogs")
/**
 * How to acquire a remote result. `streamrip`: run the streamrip plugin's `download` action with `urls: [reference]`. `lidarr`: create an acquisition request with `provider=lidarr` and `providerId=reference` (a MusicBrainz release-group id). Owner only.
 */
export type RemoteAcquisition = { via: ("streamrip" | "lidarr"), reference: string }
export type RemoteTrack = {
  provider: SearchProviderName;
  providerId: string;
  title: string;
  artists: Array<string>;
  album: (string | null);
  durationMs: (number | null);
  isrc: (string | null);
  /**
   * Public page on the provider.
   */
  url: string;
  coverUrl: (string | null);
  /**
   * Library track matched by ISRC, else by normalized title and main artist.
   */
  ownedId: (Uuid | null);
  acquisition: (RemoteAcquisition | null);
}
export type RemoteAlbum = {
  provider: SearchProviderName;
  providerId: string;
  title: string;
  artists: Array<string>;
  year: (number | null);
  releaseType: (string | null);
  trackCount: (number | null);
  /**
   * Public page on the provider.
   */
  url: string;
  coverUrl: (string | null);
  /**
   * Library album with the same normalized title and a shared artist.
   */
  ownedId: (Uuid | null);
  acquisition: (RemoteAcquisition | null);
}
export type RemoteArtist = {
  provider: SearchProviderName;
  providerId: string;
  name: string;
  disambiguation: (string | null);
  /**
   * Public page on the provider.
   */
  url: string;
  imageUrl: (string | null);
  /**
   * Library artist with the same normalized name.
   */
  ownedId: (Uuid | null);
}
export type RemoteSearchResponse = { query: string, provider: SearchProviderName, tracks: Array<RemoteTrack>, albums: Array<RemoteAlbum>, artists: Array<RemoteArtist> }
/**
 * Textual DSL from domain §4 plus optional pagination overrides. `limit` and `offset` override the DSL `limit:` directive; sorting stays in the DSL `sort:` directive. Allowed range is the §4 range (1-500).
 */
export type QueryRequest = { query: string, limit?: number, offset?: number }
export type QueryResult = {
  /**
   * Executed DSL, normalized.
   */
  query: string;
  /**
   * Resolved sort, for example `-addedAt`.
   */
  sort: string;
  items: Array<Track>;
  total: number;
  limit: number;
  offset: number;
  /**
   * Special filters parsed from the DSL query.
   */
  special?: Array<SpecialFilter>;
}
/**
 * Full replacement of the `manual` assertions on one target. Server `auto` and `import` assertions stay untouched.
 */
export type TagWriteRequest = { assertions: Array<AssertionInput> }
export type CreateTagRequest = { facet: FacetName, slug: string, name: string, color?: (string | null), hidden?: boolean, valueType?: TagValueType, parents?: Array<Uuid>, aliases?: Array<string> }
/**
 * Partial update of presentation fields. Alias and parent sets have dedicated endpoints.
 */
export type UpdateTagRequest = Partial<{ name: string, color: (string | null), hidden: boolean }>
export type AliasInput = { alias: string }
export type ParentsInput = { parents: Array<Uuid> }
export type TagBulkTarget = { type: TargetType, id: Uuid }
export type BulkTagRequest = { targets: Array<TagBulkTarget>, add: Array<Uuid>, remove: Array<Uuid> }
export type BulkTagResult = {
  /**
   * Number of targets processed by the bulk call. Replaying the same request returns the same count and leaves effective tags unchanged.
   */
  updated: number;
}
export type CreatePlaylistRequest = {
  name: string;
  description?: (string | null);
  mode?: PlaylistMode;
  /**
   * Required for auto and hybrid modes; refused for manual mode.
   */
  rule?: (string | null);
  coverId?: (Uuid | null);
  sortHint?: string;
  items?: Array<PlaylistItemInput>;
  /**
   * Folder to place the playlist in; null for the root. Another account's or an unknown folder answers 404 `playlist_folder_not_found`.
   */
  folderId?: (Uuid | null);
}
export type UpdatePlaylistRequest = Partial<{
  name: string;
  description: (string | null);
  mode: PlaylistMode;
  /**
   * Required when switching to auto or hybrid.
   */
  rule: (string | null);
  coverId: (Uuid | null);
  sortHint: string;
  /**
   * Folder to place the playlist in; null for the root. Another account's or an unknown folder answers 404 `playlist_folder_not_found`.
   */
  folderId: (Uuid | null);
}>
export type CreatePlaylistFolderRequest = { name: string, position?: number }
export type UpdatePlaylistFolderRequest = Partial<{ name: string, position: number }>
export type UpdatePlaylistItemRequest = Partial<{ position: number, origin: PlaylistItemOrigin }>
export type CreateViewRequest = { name: string, query: string, sort?: (string | null) }
export type UpdateViewRequest = Partial<{ name: string, query: string, sort: (string | null) }>
export type ScrobbleRequest = { trackId: Uuid, playedAt: Timestamp, durationPlayedMs: number, source: PlaySource }
/**
 * Partial update. `listenbrainzToken` is write-only; `null` clears it. Secrets are never returned by any response.
 */
export type ScrobbleSettingsUpdate = Partial<{ enabled: boolean, listenbrainzToken: (string | null) }>
export type LastfmStart = {
  /**
   * Last.fm authorization URL to open in the browser.
   */
  url: string;
}
export type LastfmFinish = {
  /**
   * Callback token returned by Last.fm.
   */
  token: string;
}
export type CachePurgeResult = {
  /**
   * Number of cache entries deleted.
   */
  purged: number;
  freedBytes: number;
}
export type UserList = (List & { items: Array<User> })
export type VideoList = (List & { items: Array<Video> })
export type FacetList = (List & { items: Array<Facet> })
/**
 * Effective assertions. Not paginated; `total` equals the number of returned items and `limit` equals `total`.
 */
export type AssertionViewList = (List & { items: Array<AssertionView> })
export type PlaylistList = (List & { items: Array<Playlist> })
export type PlaylistFolderList = (List & { items: Array<PlaylistFolder> })
export type PlaylistItemList = (List & { items: Array<PlaylistItemDetail> })
export type SavedViewList = (List & { items: Array<SavedView> })
export type PluginAction = { name: string, description: string }
export type PluginTheme = { id: string, name: string, colorScheme: ("dark" | "light"), themeColor?: string, tokens: Record<string, string>, css?: string }
export type PluginUiSlot = { slot: ("sidebar.footer" | "player.badge" | "home.banner" | "settings.banner"), title: string, body?: string, badge?: string, href?: string, action?: string, actionLabel?: string }
export type PluginUi = Partial<{ css: string, slots: Array<PluginUiSlot> }>
export type PluginInfo = { id: string, name: string, version: string, description: string, enabled: boolean, actions: Array<PluginAction>, themes?: Array<PluginTheme>, ui?: PluginUi }
export type PluginList = (List & { items: Array<PluginInfo> })
export type PluginActionRequest = Partial<{ input: Record<string, unknown> }>
export type PluginActionResult = { ok: boolean, result?: unknown }
export type JobList = (List & { items: Array<Job> })
export type AcquisitionRequestList = (List & { items: Array<AcquisitionRequest> })
export type DiscoverResultList = (List & { items: Array<DiscoverResult> })
export type CacheList = (List & { items: Array<CacheEntry> })
export type PlayList = (List & { items: Array<Play> })
export type ImportList = (List & { items: Array<ImportReport> })
export type LidarrProfile = { id: number, name: string }
export type LidarrStatus = {
  /**
   * True when `SONAR_LIDARR_URL` is set; the Lidarr settings then cannot change through the API.
   */
  pinned: boolean;
  /**
   * True when `SONAR_LIDARR_QUALITY_PROFILE_ID` or `SONAR_LIDARR_METADATA_PROFILE_ID` is set in the environment.
   */
  profilesPinned: boolean;
  /**
   * `unconfigured` when no Lidarr URL and API key are known.
   */
  state: ("unconfigured" | "ok" | "unreachable");
  /**
   * Lidarr base URL without credentials.
   */
  url: (string | null);
  /**
   * Lidarr version when `state` is `ok`.
   */
  version: (string | null);
  /**
   * Folder where Lidarr places acquired albums, from the settings or the first Lidarr root folder.
   */
  rootFolder: (string | null);
  /**
   * Why the probe failed when `state` is `unreachable`.
   */
  detail: (string | null);
  /**
   * Configured Lidarr quality profile id, or 0 to use Lidarr's first profile.
   */
  qualityProfileId: number;
  /**
   * Configured Lidarr metadata profile id, or 0 to use Lidarr's first profile.
   */
  metadataProfileId: number;
  /**
   * Available quality profiles returned by Lidarr when `state` is `ok`.
   */
  qualityProfiles: Array<LidarrProfile>;
  /**
   * Available metadata profiles returned by Lidarr when `state` is `ok`.
   */
  metadataProfiles: Array<LidarrProfile>;
}
export type LastfmStatus = {
  /**
   * True when both an API key and a shared secret are known.
   */
  configured: boolean;
  /**
   * True when a Last.fm variable is set in the server environment.
   */
  pinned: boolean;
}
export type DiscogsStatus = {
  /**
   * True when a Discogs personal access token is configured.
   */
  configured: boolean;
  /**
   * True when `SONAR_DISCOGS_TOKEN` is set in the server environment.
   */
  pinned: boolean;
}
export type SearchIntegrationStatus = { providers: Array<("deezer" | "musicbrainz" | "discogs")>, musicbrainzContact: string, pinned: boolean }
export type ListenbrainzIntegrationStatus = { apiUrl: string, labsUrl: string, recommendationsEnabled: boolean, pinned: boolean }
export type LyricsIntegrationStatus = { online: boolean, pinned: boolean }
/**
 * Status of the external services, from the server environment or the stored settings. Never contains a key or a secret.
 */
export type IntegrationsStatus = { lidarr: LidarrStatus, lastfm: LastfmStatus, discogs: DiscogsStatus, search: SearchIntegrationStatus, listenbrainz: ListenbrainzIntegrationStatus, lyrics: LyricsIntegrationStatus }
export type LidarrSettingsUpdate = {
  /**
   * Lidarr base URL, http or https.
   */
  url: string;
  /**
   * Lidarr API key; omit to keep the stored key.
   */
  apiKey?: string;
  /**
   * Lidarr root folder for acquired albums; empty uses the first Lidarr root folder.
   */
  rootFolder?: string;
  /**
   * Lidarr quality profile id; 0 uses Lidarr's first profile.
   */
  qualityProfileId?: number;
  /**
   * Lidarr metadata profile id; 0 uses Lidarr's first profile.
   */
  metadataProfileId?: number;
}
export type LastfmSettingsUpdate = { apiKey: string, sharedSecret: string }
export type DiscogsSettingsUpdate = { token: string }
export type SearchSettingsUpdate = { providers: Array<("deezer" | "musicbrainz" | "discogs")>, musicbrainzContact?: string }
export type DiscogsDiscoverItem = { id: string, type: ("master" | "release" | "artist"), title: string, artists: Array<string>, year: (number | null), genres: Array<string>, styles: Array<string>, label: (string | null), format: (string | null), country: (string | null), coverUrl: (string | null), url: string, ownedId: (string | null) }
export type DiscogsDiscoverResponse = { items: Array<DiscogsDiscoverItem> }
export type ListenbrainzSettingsUpdate = { apiUrl: string, labsUrl: string, recommendationsEnabled: boolean }
export type LyricsSettingsUpdate = { online: boolean }
/**
 * `write` includes `read`; `full` includes `write` and everything else the account can do.
 */
export type ApiTokenScope = ("read" | "write" | "full")
export type ApiToken = {
  id: Uuid;
  name: string;
  scope: ApiTokenScope;
  createdAt: string;
  /**
   * Null when the token never expires.
   */
  expiresAt: (string | null);
  /**
   * Precise to the minute.
   */
  lastUsedAt: (string | null);
  /**
   * Client address of the last use, behind trusted proxies.
   */
  lastUsedAddress: (string | null);
  /**
   * Normalized CIDR ranges the token works from. Empty for any address.
   */
  allowedNetworks: Array<string>;
  /**
   * Token that created this one, null when created with a session or the server key.
   */
  parentId: (Uuid | null);
  /**
   * True when created with `SONAR_API_TOKEN`.
   */
  fromServerKey: boolean;
}
export type ApiTokenList = { items: Array<ApiToken> }
export type ApiTokenCreate = {
  name: string;
  scope: ApiTokenScope;
  /**
   * Null for a token that never expires. A child token expires with its parent at the latest.
   */
  expiresInDays: (number | null);
  /**
   * IP addresses or CIDR ranges. Omitted or empty means any address, or the networks of the parent for a child token.
   */
  allowedNetworks?: Array<string>;
  /**
   * Account password. Required with a session for the `full` scope, ignored otherwise.
   */
  currentPassword?: string;
}
export type ApiTokenCreated = {
  apiToken: ApiToken;
  /**
   * Shown once.
   */
  token: string;
}
export type SecurityEventKind = ("token_created" | "token_revoked" | "token_new_address" | "token_refused_address" | "server_key_changed" | "password_changed" | "subsonic_password_set" | "subsonic_password_removed" | "account_created" | "account_password_reset" | "account_deleted" | "federation_grant_created" | "federation_grant_revoked")
export type SecurityEvent = {
  id: Uuid;
  kind: SecurityEventKind;
  actor: {
    kind: ("session" | "api_token" | "server_key");
    tokenId: (string | null);
    /**
     * Name of the token at the time of the event, kept after its revocation.
     */
    name: (string | null);
  };
  /**
   * Client address, behind trusted proxies.
   */
  address: (string | null);
  /**
   * Name of the token, account or linked server concerned, or the new access of the server key.
   */
  subject: (string | null);
  createdAt: string;
  seenAt: (string | null);
}
export type SecurityEventList = (List & { items: Array<SecurityEvent> })
export type SecurityAlerts = { events: Array<SecurityEvent>, expiringTokens: Array<ApiToken> }
export type SecurityAlertsSeen = { eventIds: Array<Uuid> }
export type ServerKeyAccess = ("off" | "read" | "write" | "full")
export type ServerKey = {
  /**
   * False when `SONAR_API_TOKEN` is empty; `access` and `maxAccess` are then `off`.
   */
  configured: boolean;
  access: ServerKeyAccess;
  maxAccess: ServerKeyAccess;
}
export type ServerKeyUpdate = { access: ServerKeyAccess }
/**
 * Subsonic password status of the current account. Never contains the password.
 */
export type SubsonicSettings = {
  configured: boolean;
  /**
   * Username to enter in the Subsonic client.
   */
  username: string;
  restPath: "/rest";
  createdAt: (Timestamp | null);
}
/**
 * A freshly generated Subsonic password. Returned once by `rotateSubsonicPassword`.
 */
export type SubsonicPassword = {
  username: string;
  /**
   * Random base64url secret, never returned again.
   */
  password: string;
  createdAt: Timestamp;
}

    // </Schemas>
    }
  
  export namespace Endpoints {
  // <Endpoints>
  
  /**
 * Public. `setupRequired` stays true until the first owner account exists, then it is false forever.
 */
export type get_GetAuthStatus = {
      method: "GET",
      path: "/api/v1/auth/status",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.AuthStatus,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Public and allowed once. Creates the owner, sets the httpOnly `sonar_session` cookie and returns the CSRF token. Once an owner exists it answers 409 `already_setup`. The CSRF header is accepted but not enforced before a session exists (bootstrap exemption).
 */
export type post_SetupAccount = {
      method: "POST",
      path: "/api/v1/auth/setup",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.SetupRequest,
          }
      responses: {201: Schemas.Me,
400: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {201: { "Set-Cookie": string },
429: { "Retry-After": number },
},
    }
/**
 * Public. Sets the httpOnly `sonar_session` cookie and returns the current user with the CSRF token required by later mutations. The CSRF header is accepted but not enforced before a session exists (bootstrap exemption). Failed attempts are limited per account and per client address over a sliding window; a blocked attempt answers 429 with `Retry-After` and does not check the password.
 */
export type post_Login = {
      method: "POST",
      path: "/api/v1/auth/login",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.LoginRequest,
          }
      responses: {200: Schemas.Me,
400: Schemas.Problem,
401: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {200: { "Set-Cookie": string },
429: { "Retry-After": number },
},
    }
/**
 * Deletes the server-side session and clears the `sonar_session` cookie.
 */
export type post_Logout = {
      method: "POST",
      path: "/api/v1/auth/logout",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header:  { "X-Sonar-CSRF": string },
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The returned `csrfToken` must be sent as `X-Sonar-CSRF` on every mutation made with the session cookie. It is null with a bearer token, which needs none.
 */
export type get_GetMe = {
      method: "GET",
      path: "/api/v1/auth/me",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.Me,
401: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Partial update. Changing the password requires `currentPassword`, whose failed checks share the login limit of the account and client address (429 with `Retry-After`). Every field is validated before anything is written. A password change keeps the calling session and, in the same transaction, deletes the account's other sessions, its playback players not bound to this session and its Subsonic password together with its `apiKey`. A stale `If-Unmodified-Since` answers 409 `stale_write`.
 */
export type patch_UpdateMe = {
      method: "PATCH",
      path: "/api/v1/auth/me",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string, "If-Unmodified-Since": string }>,
        
        body:  Schemas.UpdateMeRequest,
          }
      responses: {200: Schemas.Me,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Lists the owner and every member account, oldest first. A member answers 403.
 */
export type get_ListUsers = {
      method: "GET",
      path: "/api/v1/users",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.UserList,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Creates a `member` account with the same username and password rules as setup. `displayName` defaults to the username. A username already used by any account, compared without case, answers 409 `username_taken`. The new member starts without a session.
 */
export type post_CreateUser = {
      method: "POST",
      path: "/api/v1/users",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.CreateUserRequest,
          }
      responses: {201: Schemas.User,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Changes `displayName`, `password` or both. Resetting the password revokes every session of the member, the playback players attached to them and its Subsonic password, in the same transaction; the member must sign in again with the new password. The owner account is never managed here: targeting it answers 409 `owner_protected`, and the owner changes its own profile through `PATCH /auth/me`. An unknown account answers 404 `user_not_found`.
 */
export type patch_UpdateUser = {
      method: "PATCH",
      path: "/api/v1/users/{userId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { userId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.UpdateUserRequest,
          }
      responses: {200: Schemas.User,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Irreversible. In one transaction, deletes the member and every row it owns: sessions, playback players and offers, favorites, plays and their scrobble outbox, scrobbling settings and connections, Subsonic password, playlists with their items, saved views, share links, rooms it hosts, taste blends it sent and consents it gave, acquisition requests and imports it created. Playlist items it added elsewhere keep their track and lose `addedBy`; a room or taste blend of another account that invited it keeps its data but no longer has a recipient. The library, tags and the owner's data are not touched. Open playback event streams of the member are closed. The owner account cannot be deleted (409 `owner_protected`). An unknown account answers 404 `user_not_found`.
 */
export type delete_DeleteUser = {
      method: "DELETE",
      path: "/api/v1/users/{userId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { userId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Computed on read. `lastScanAt` is null until the first successful scan.
 */
export type get_GetLibraryStats = {
      method: "GET",
      path: "/api/v1/library/stats",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.LibraryStats,
401: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Returns the effective paths: an environment variable wins over the stored value, which wins over the default. `pinned` names the fields set by the environment, which `PUT` refuses to change. Each folder reports whether it is currently readable. Owner only.
 */
export type get_GetLibraryPaths = {
      method: "GET",
      path: "/api/v1/library/paths",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.LibraryPaths,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Stores the given fields and leaves absent ones unchanged. Paths must be absolute; the inbox and the managed library are created when missing, folders must already exist, and no path may contain another. Folders are indexed where they are by the next scan; a folder that is removed or unreadable leaves its tracks marked missing, never deleted. Does not start a scan. Owner only.
 */
export type put_UpdateLibraryPaths = {
      method: "PUT",
      path: "/api/v1/library/paths",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.LibraryPathsUpdate,
          }
      responses: {200: Schemas.LibraryPaths,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Never returns a token.
 */
export type get_GetFederation = {
      method: "GET",
      path: "/api/v1/federation",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.Federation,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Returns the access token once; only its hash is stored. The token reads the federation catalogue, audio and covers, and nothing else.
 */
export type post_CreateFederationGrant = {
      method: "POST",
      path: "/api/v1/federation/grants",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.FederationGrantCreate,
          }
      responses: {201: Schemas.FederationGrantCreated,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only.
 */
export type delete_RevokeFederationGrant = {
      method: "DELETE",
      path: "/api/v1/federation/grants/{grantId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { grantId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Contacts the server before storing anything, then imports its catalogue in the background. Plain HTTP is accepted only for a private address or a local name. Answers 422 `invalid_peer_url`, `peer_unreachable` or `peer_unauthorized`, and 409 `peer_is_self` or `peer_exists`. A server removed earlier gets its tracks back.
 */
export type post_AddFederationPeer = {
      method: "POST",
      path: "/api/v1/federation/peers",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.FederationPeerCreate,
          }
      responses: {201: Schemas.FederationPeer,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Erases the stored token and hides the tracks of that server. Tags, playlists, favorites and plays are kept.
 */
export type delete_RemoveFederationPeer = {
      method: "DELETE",
      path: "/api/v1/federation/peers/{peerId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { peerId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Waits for the outcome and returns the updated server.
 */
export type post_SyncFederationPeer = {
      method: "POST",
      path: "/api/v1/federation/peers/{peerId}/sync",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { peerId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.FederationPeer,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * For another server, with a grant token. Lists tracks whose file is here, never those imported from a third server. `revision` changes whenever the listed content does; `limit=0` returns it without any item.
 */
export type get_GetFederationCatalog = {
      method: "GET",
      path: "/api/v1/federation/catalog",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ cursor: Schemas.Uuid, limit: number }>,
        
        
        
        
          }
      responses: {200: Schemas.FederationCatalog,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Same formats, ranges and ETags as `GET /stream/{trackId}`, with a grant token.
 */
export type get_StreamFederationTrack = {
      method: "GET",
      path: "/api/v1/federation/stream/{trackId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ format: ("original" | "aac" | "opus"), maxBitrate: number, timeOffset: number }>,
        path:  { trackId: Schemas.Uuid },
        header?:  Partial<{ Range: string, "If-None-Match": string }>,
        
        
          }
      responses: {200: Blob,
206: Blob,
304: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
416: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {200: { "Accept-Ranges": "bytes", ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
206: { "Accept-Ranges": "bytes", "Content-Range": string, ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
304: { ETag: string },
416: { "Content-Range": string },
429: { "Retry-After": number },
},
    }
export type get_GetFederationCover = {
      method: "GET",
      path: "/api/v1/federation/covers/{coverId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { coverId: Schemas.Uuid },
        header?:  Partial<{ Range: string, "If-None-Match": string }>,
        
        
          }
      responses: {200: unknown,
206: unknown,
304: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
416: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {304: { ETag: string },
416: { "Content-Range": string },
429: { "Retry-After": number },
},
    }
/**
 * Returns the portable export documented in `docs/spec/export.md`: facets, tags with aliases and parents, tracks, assertions with provenance, playlists and saved views. Audio files are not included. Owner only: the export is a backup of the whole server, including the playlists and views of every account, so a member answers 403.
 */
export type get_ExportLibrary = {
      method: "GET",
      path: "/api/v1/library/export",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.LibraryExport,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Enqueues a `scan` job and answers 202 with it. The request body is optional. `Idempotency-Key` replays the same response for 24 hours for the same key and the same body. With `wait=true` the call blocks until the scan reaches a terminal state and returns that job. Owner only.
 */
export type post_StartScan = {
      method: "POST",
      path: "/api/v1/library/scan",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ wait: boolean }>,
        
        header?:  Partial<{ "X-Sonar-CSRF": string, "Idempotency-Key": string }>,
        
        body:  Schemas.ScanRequest,
          }
      responses: {200: Schemas.Job,
202: Schemas.Job,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Returns video clips imported from the inbox, newest first. Files marked missing are hidden.
 */
export type get_ListVideos = {
      method: "GET",
      path: "/api/v1/videos",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ q: string, limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.VideoList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Serves the original video file. Answers 206 for a satisfiable `Range`, 200 otherwise, and 304 for a matching `If-None-Match`. The client player handles playback from the original container.
 */
export type get_StreamVideo = {
      method: "GET",
      path: "/api/v1/videos/{videoId}/stream",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { videoId: Schemas.Uuid },
        header?:  Partial<{ Range: string, "If-None-Match": string }>,
        
        
          }
      responses: {200: unknown,
206: unknown,
304: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
416: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {200: { "Accept-Ranges": "bytes", ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
206: { "Accept-Ranges": "bytes", "Content-Range": string, ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
304: { ETag: string },
416: { "Content-Range": string },
429: { "Retry-After": number },
},
    }
export type head_HeadVideo = {
      method: "HEAD",
      path: "/api/v1/videos/{videoId}/stream",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { videoId: Schemas.Uuid },
        header?:  Partial<{ Range: string }>,
        
        
          }
      responses: {200: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {200: { "Accept-Ranges": "bytes", ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
429: { "Retry-After": number },
},
    }
/**
 * Unknown sort values answer 422 `invalid_sort`.
 */
export type get_ListArtists = {
      method: "GET",
      path: "/api/v1/artists",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ q: string, favorite: boolean, sort: ("name" | "-name" | "addedAt" | "-addedAt" | "trackCount" | "-trackCount" | "albumCount" | "-albumCount"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.ArtistList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_GetArtist = {
      method: "GET",
      path: "/api/v1/artists/{artistId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { artistId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.Artist,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Local data only. `stats.playCount`, `stats.lastPlayedAt`, `topTracks` and `relatedArtists[].coListenDays` use the current account's plays and never another account's. `discography` groups the albums credited to the artist by release type; `appearsOn` lists albums where only a track credits the artist. Unknown artists answer 404 `artist_not_found`.
 */
export type get_GetArtistOverview = {
      method: "GET",
      path: "/api/v1/artists/{artistId}/overview",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { artistId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.ArtistOverview,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Idempotent. The follow is stored before any Lidarr call and survives a Lidarr failure. When Lidarr is configured and the caller is the owner, an artist missing from Lidarr is added with no monitored album, no monitored new items and no search, so nothing is downloaded. An artist already in Lidarr is left unchanged. `lidarr` reports the outcome.
 */
export type put_FollowArtist = {
      method: "PUT",
      path: "/api/v1/artists/{artistId}/follow",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { artistId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.ArtistFollow,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Idempotent. Never changes Lidarr.
 */
export type delete_UnfollowArtist = {
      method: "DELETE",
      path: "/api/v1/artists/{artistId}/follow",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { artistId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Most recent follow first.
 */
export type get_ListArtistFollows = {
      method: "GET",
      path: "/api/v1/artist-follows",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.ArtistFollowList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Merges the MusicBrainz releases the server collected in the background with the Lidarr calendar, unmonitored albums included, between `today - pastDays` and `today + futureDays` (UTC), and keeps the releases of artists followed by the current account. A release known by both is returned once, from Lidarr. Upcoming releases come first by ascending date, then past releases by descending date. `owned` marks a release already in the library. Answers 503 `provider_unavailable` when neither source is enabled, or when MusicBrainz is disabled and Lidarr is unreachable.
 */
export type get_ListFollowedReleases = {
      method: "GET",
      path: "/api/v1/artist-follows/releases",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ pastDays: number, futureDays: number }>,
        
        
        
        
          }
      responses: {200: Schemas.FollowedReleases,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
503: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_ListAlbums = {
      method: "GET",
      path: "/api/v1/albums",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ q: string, artistId: Schemas.Uuid, year: number, releaseType: Schemas.ReleaseType, favorite: boolean, sort: ("title" | "-title" | "year" | "-year" | "addedAt" | "-addedAt" | "durationMs" | "-durationMs"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.AlbumList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The detail response embeds the album tracks ordered by disc number then track number.
 */
export type get_GetAlbum = {
      method: "GET",
      path: "/api/v1/albums/{albumId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { albumId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.AlbumDetail,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Filters compose with AND.
 */
export type get_ListTracks = {
      method: "GET",
      path: "/api/v1/tracks",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ q: string, albumId: Schemas.Uuid, artistId: Schemas.Uuid, tagId: Schemas.Uuid, sort: ("title" | "-title" | "artist" | "-artist" | "album" | "-album" | "addedAt" | "-addedAt" | "releaseDate" | "-releaseDate" | "durationMs" | "-durationMs" | "playCount" | "-playCount"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.TrackList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_GetTrack = {
      method: "GET",
      path: "/api/v1/tracks/{trackId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { trackId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.Track,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Private to the account. An item never annotated answers `favorite: false` and `rating: null`. Unknown types and items answer 404 `not_found`.
 */
export type get_GetAnnotation = {
      method: "GET",
      path: "/api/v1/annotations/{targetType}/{targetId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { targetType: Schemas.AnnotationTargetType_schemas, targetId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.Annotation,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * A property left out keeps its value. `rating: null` clears the rating. For a track, `favorite` is the state `/api/v1/tracks/{trackId}/favorite` changes. Subsonic clients read and write the same values.
 */
export type patch_ChangeAnnotation = {
      method: "PATCH",
      path: "/api/v1/annotations/{targetType}/{targetId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { targetType: Schemas.AnnotationTargetType_schemas, targetId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.AnnotationChange,
          }
      responses: {200: Schemas.Annotation,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Repeating this operation preserves the original creation timestamp.
 */
export type put_AddTrackFavorite = {
      method: "PUT",
      path: "/api/v1/tracks/{trackId}/favorite",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { trackId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
/**
 * Succeeds if the track exists, even if it is not a favorite.
 */
export type delete_RemoveTrackFavorite = {
      method: "DELETE",
      path: "/api/v1/tracks/{trackId}/favorite",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { trackId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
export type get_ListSimilarTracks = {
      method: "GET",
      path: "/api/v1/tracks/{trackId}/similar",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number }>,
        path:  { trackId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.TrackList,
401: Schemas.Problem,
404: Schemas.Problem,
422: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
export type get_GetTrackLyrics = {
      method: "GET",
      path: "/api/v1/tracks/{trackId}/lyrics",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { trackId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.TrackLyrics,
401: Schemas.Problem,
404: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
export type get_ListShareLinks = {
      method: "GET",
      path: "/api/v1/shares",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.ShareLinkList,
401: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
export type post_CreateShareLink = {
      method: "POST",
      path: "/api/v1/shares",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.CreateShareLinkRequest,
          }
      responses: {201: Schemas.ShareLink,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
export type delete_DeleteShareLink = {
      method: "DELETE",
      path: "/api/v1/shares/{shareId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { shareId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
export type get_GetPublicShare = {
      method: "GET",
      path: "/api/v1/public/shares/{token}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { token: string },
        
        
        
          }
      responses: {200: Schemas.PublicShare,
404: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
export type get_RenderPublicSharePage = {
      method: "GET",
      path: "/share/{token}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { token: string },
        
        
        
          }
      responses: {200: string,
404: string,
500: Schemas.Problem,
},
      
    }
/**
 * One paginated sub-list per requested type; `limit` and `offset` apply to each type.
 */
export type get_Search = {
      method: "GET",
      path: "/api/v1/search",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query:  { q: string, types?: Array<("track" | "album" | "artist" | "tag")>, limit?: number, offset?: number },
        
        
        
        
          }
      responses: {200: Schemas.SearchResponse,
400: Schemas.Problem,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Queries one metadata service (Deezer, MusicBrainz or Discogs) and marks each result already in the library (`ownedId`) and how to acquire it (`acquisition`). Results are cached for ten minutes per provider, query, types and limit. A provider left out of `SONAR_SEARCH_PROVIDERS` answers `503` with `code=provider_disabled`; an unreachable, failing, slow, unconfigured or undecodable service answers `503` with `code=provider_unavailable`.
 */
export type get_SearchRemote = {
      method: "GET",
      path: "/api/v1/search/remote",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query:  { q: string, provider: Schemas.SearchProviderName, types?: Array<("track" | "album" | "artist")>, limit?: number },
        
        
        
        
          }
      responses: {200: Schemas.RemoteSearchResponse,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
503: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Facets are typed columns, never string prefixes. Counts are computed over effective tags.
 */
export type get_ListFacets = {
      method: "GET",
      path: "/api/v1/facets",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.FacetList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_ListTags = {
      method: "GET",
      path: "/api/v1/tags",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ facet: Schemas.FacetName, q: string, hidden: boolean, parentId: Schemas.Uuid, sort: ("name" | "-name" | "facet" | "-facet" | "createdAt" | "-createdAt"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.TagList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Slug must be unique per facet; a duplicate answers 409 `slug_conflict`. Owner only.
 */
export type post_CreateTag = {
      method: "POST",
      path: "/api/v1/tags",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.CreateTagRequest,
          }
      responses: {201: Schemas.Tag,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_GetTagGraph = {
      method: "GET",
      path: "/api/v1/tags/graph",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ minCooccurrence: number, includeHidden: boolean }>,
        
        
        
        
          }
      responses: {200: Schemas.TagGraph,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_GetTag = {
      method: "GET",
      path: "/api/v1/tags/{tagId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { tagId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.Tag,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Partial update of presentation fields. A stale `If-Unmodified-Since` answers 409 `stale_write`. Owner only.
 */
export type patch_UpdateTag = {
      method: "PATCH",
      path: "/api/v1/tags/{tagId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { tagId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string, "If-Unmodified-Since": string }>,
        
        body:  Schemas.UpdateTagRequest,
          }
      responses: {200: Schemas.Tag,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Cascades to every assertion targeting this tag (domain rule 7). Owner only.
 */
export type delete_DeleteTag = {
      method: "DELETE",
      path: "/api/v1/tags/{tagId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { tagId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Aliases resolve at write time and at query time. Owner only.
 */
export type post_AddTagAlias = {
      method: "POST",
      path: "/api/v1/tags/{tagId}/aliases",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { tagId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.AliasInput,
          }
      responses: {201: Schemas.Tag,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type delete_RemoveTagAlias = {
      method: "DELETE",
      path: "/api/v1/tags/{tagId}/aliases/{alias}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { tagId: Schemas.Uuid, alias: string },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Multi-parent tags substitute in search transitively. A cycle answers 409 `parent_cycle`. Owner only.
 */
export type put_ReplaceTagParents = {
      method: "PUT",
      path: "/api/v1/tags/{tagId}/parents",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { tagId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.ParentsInput,
          }
      responses: {200: Schemas.Tag,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_ListTagTracks = {
      method: "GET",
      path: "/api/v1/tags/{tagId}/tracks",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ sort: ("title" | "-title" | "artist" | "-artist" | "album" | "-album" | "addedAt" | "-addedAt" | "releaseDate" | "-releaseDate" | "durationMs" | "-durationMs" | "playCount" | "-playCount"), limit: number, offset: number }>,
        path:  { tagId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.TrackList,
401: Schemas.Problem,
404: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Includes inherited album and artist assertions with their provenance.
 */
export type get_GetTrackTags = {
      method: "GET",
      path: "/api/v1/tracks/{trackId}/tags",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ includeInherited: boolean }>,
        path:  { trackId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.AssertionViewList,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Replaces only `manual` assertions for this track; `auto` and `import` assertions are preserved. Owner only.
 */
export type put_ReplaceTrackTags = {
      method: "PUT",
      path: "/api/v1/tracks/{trackId}/tags",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { trackId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.TagWriteRequest,
          }
      responses: {200: Schemas.AssertionViewList,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Includes inherited artist assertions with their provenance.
 */
export type get_GetAlbumTags = {
      method: "GET",
      path: "/api/v1/albums/{albumId}/tags",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ includeInherited: boolean }>,
        path:  { albumId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.AssertionViewList,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Replaces only `manual` assertions for this album; `auto` and `import` assertions are preserved. Does not copy onto tracks. Owner only.
 */
export type put_ReplaceAlbumTags = {
      method: "PUT",
      path: "/api/v1/albums/{albumId}/tags",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { albumId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.TagWriteRequest,
          }
      responses: {200: Schemas.AssertionViewList,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_GetArtistTags = {
      method: "GET",
      path: "/api/v1/artists/{artistId}/tags",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ includeInherited: boolean }>,
        path:  { artistId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.AssertionViewList,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Replaces only `manual` assertions for this artist; `auto` and `import` assertions are preserved. Owner only.
 */
export type put_ReplaceArtistTags = {
      method: "PUT",
      path: "/api/v1/artists/{artistId}/tags",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { artistId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.TagWriteRequest,
          }
      responses: {200: Schemas.AssertionViewList,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Applies `add` and `remove` tag ids to every target. Replacement happens per target for the listed tag ids only; other manual assertions are untouched. Unknown tag or target ids answer 404, invalid combinations 422, and nothing is written. Owner only.
 */
export type post_BulkTag = {
      method: "POST",
      path: "/api/v1/tags/bulk",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.BulkTagRequest,
          }
      responses: {200: Schemas.BulkTagResult,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Returns the current user's playlists. `ownerId` narrows the list explicitly. An invalid stored rule does not hide the playlist. Counts are zero until the rule is repaired.
 */
export type get_ListPlaylists = {
      method: "GET",
      path: "/api/v1/playlists",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ mode: Schemas.PlaylistMode, q: string, ownerId: Schemas.Uuid, sort: ("name" | "-name" | "createdAt" | "-createdAt" | "updatedAt" | "-updatedAt" | "itemCount" | "-itemCount"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.PlaylistList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * A playlist in `auto` or `hybrid` mode requires `rule`; otherwise 422 `invalid_playlist_mode`. A `folderId` that is unknown or owned by another account answers 404 `playlist_folder_not_found`.
 */
export type post_CreatePlaylist = {
      method: "POST",
      path: "/api/v1/playlists",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.CreatePlaylistRequest,
          }
      responses: {201: Schemas.Playlist,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Returns metadata even when the stored rule is invalid. Counts are zero until the rule is repaired.
 */
export type get_GetPlaylist = {
      method: "GET",
      path: "/api/v1/playlists/{playlistId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { playlistId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.Playlist,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Partial update. Switching to `auto` or `hybrid` requires a `rule`. An invalid replacement rule answers 422 without updating metadata. Metadata edits may leave an invalid stored rule unchanged; counts are then zero. A stale `If-Unmodified-Since` answers 409 `stale_write`. `folderId` moves the playlist into one of the caller's folders, or to the root with null; an unknown or foreign folder answers 404 `playlist_folder_not_found`.
 */
export type patch_UpdatePlaylist = {
      method: "PATCH",
      path: "/api/v1/playlists/{playlistId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { playlistId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string, "If-Unmodified-Since": string }>,
        
        body:  Schemas.UpdatePlaylistRequest,
          }
      responses: {200: Schemas.Playlist,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type delete_DeletePlaylist = {
      method: "DELETE",
      path: "/api/v1/playlists/{playlistId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { playlistId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * In `auto` and `hybrid` modes the items are resolved from the rule, then exclusions and pins are applied. An invalid rule answers 422 `invalid_query` with `position`.
 */
export type get_ListPlaylistItems = {
      method: "GET",
      path: "/api/v1/playlists/{playlistId}/items",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ origin: Schemas.PlaylistItemOrigin, sort: ("position" | "-position" | "addedAt" | "-addedAt"), limit: number, offset: number }>,
        path:  { playlistId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.PlaylistItemList,
401: Schemas.Problem,
404: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * `manual` playlists only accept origin `manual`. `auto` and `hybrid` accept `manual`, `pin` or `exclusion`; pins and exclusions are refused on manual playlists with 422 `invalid_playlist_mode`, and a pin that collides with an exclusion answers 409 `conflicting_item`.
 */
export type post_AddPlaylistItem = {
      method: "POST",
      path: "/api/v1/playlists/{playlistId}/items",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { playlistId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.PlaylistItemInput,
          }
      responses: {201: Schemas.PlaylistItemDetail,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Changing origin between pin and exclusion on a hybrid playlist is validated like an add.
 */
export type patch_UpdatePlaylistItem = {
      method: "PATCH",
      path: "/api/v1/playlists/{playlistId}/items/{trackId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { playlistId: Schemas.Uuid, trackId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string, "If-Unmodified-Since": string }>,
        
        body:  Schemas.UpdatePlaylistItemRequest,
          }
      responses: {200: Schemas.PlaylistItemDetail,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type delete_RemovePlaylistItem = {
      method: "DELETE",
      path: "/api/v1/playlists/{playlistId}/items/{trackId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { playlistId: Schemas.Uuid, trackId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Runs the domain §5 resolution (rule, exclusions, pins) and returns the ordered content. An invalid rule answers 422 `invalid_query` with `position`. No body.
 */
export type post_ResolvePlaylist = {
      method: "POST",
      path: "/api/v1/playlists/{playlistId}/resolve",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { playlistId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.PlaylistResolveResult,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Materializes the resolved content as manual items at their current positions, switches mode to `manual` and clears `rule`. Irreversible. Freezing an already-manual playlist is an idempotent no-op returning 200; an invalid auto or hybrid rule answers 422 `invalid_query`. No body.
 */
export type post_FreezePlaylist = {
      method: "POST",
      path: "/api/v1/playlists/{playlistId}/freeze",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { playlistId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.Playlist,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Returns the current user's playlist folders ordered by `position`, then `createdAt`, then `id`. Folders are private to their owner and hold playlists only, never other folders.
 */
export type get_ListPlaylistFolders = {
      method: "GET",
      path: "/api/v1/playlist-folders",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.PlaylistFolderList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The name is trimmed and must keep 1 to 200 characters, otherwise 422 `invalid_body`. Without `position` the folder is placed after the last one.
 */
export type post_CreatePlaylistFolder = {
      method: "POST",
      path: "/api/v1/playlist-folders",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.CreatePlaylistFolderRequest,
          }
      responses: {201: Schemas.PlaylistFolder,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Another account's folder answers 404 `playlist_folder_not_found`.
 */
export type get_GetPlaylistFolder = {
      method: "GET",
      path: "/api/v1/playlist-folders/{folderId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { folderId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.PlaylistFolder,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type patch_UpdatePlaylistFolder = {
      method: "PATCH",
      path: "/api/v1/playlist-folders/{folderId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { folderId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.UpdatePlaylistFolderRequest,
          }
      responses: {200: Schemas.PlaylistFolder,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Never deletes a playlist. The folder's playlists move back to the root (`folderId: null`) with their content, rule, mode and `updatedAt` unchanged.
 */
export type delete_DeletePlaylistFolder = {
      method: "DELETE",
      path: "/api/v1/playlist-folders/{folderId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { folderId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type get_ListViews = {
      method: "GET",
      path: "/api/v1/views",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ sort: ("name" | "-name" | "createdAt" | "-createdAt" | "updatedAt" | "-updatedAt"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.SavedViewList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The query is validated before persisting; an invalid DSL answers 422 `invalid_query` with `position`.
 */
export type post_CreateView = {
      method: "POST",
      path: "/api/v1/views",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.CreateViewRequest,
          }
      responses: {201: Schemas.SavedView,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * An invalid replacement query answers 422 without updating the view. Metadata edits may leave an invalid stored query unchanged.
 */
export type patch_UpdateView = {
      method: "PATCH",
      path: "/api/v1/views/{viewId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { viewId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string, "If-Unmodified-Since": string }>,
        
        body:  Schemas.UpdateViewRequest,
          }
      responses: {200: Schemas.SavedView,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type delete_DeleteView = {
      method: "DELETE",
      path: "/api/v1/views/{viewId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { viewId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Validates and executes the textual DSL from domain §4. Invalid syntax answers 422 `invalid_query` with `position`. The request `limit` and `offset` override the DSL `limit:` directive; sorting comes from the DSL `sort:` directive. This POST is read-only but still requires the CSRF header with a session cookie.
 */
export type post_RunQuery = {
      method: "POST",
      path: "/api/v1/query",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.QueryRequest,
          }
      responses: {200: Schemas.QueryResult,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * A player is connected while it holds an open playback event stream, whatever network it uses. The calling player is excluded. The list is never persisted and never includes a player of another account.
 */
export type get_ListPlaybackPlayers = {
      method: "GET",
      path: "/api/v1/playback/players",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header:  { "X-Sonar-Playback-Player": string },
        
        
          }
      responses: {200: Schemas.PlaybackPlayerList,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Each registration creates a new player and issues a secret proof once. The proof belongs to the session or token that registered this player, never extends the session, and must not be used by another tab. Logout or session expiry revokes it.
 */
export type post_RegisterPlaybackPlayer = {
      method: "POST",
      path: "/api/v1/playback/players",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.RegisterPlaybackPlayerRequest,
          }
      responses: {201: Schemas.PlaybackPlayerRegistration,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {201: { "Cache-Control": "private, no-store" },
429: { "Retry-After": number },
},
    }
/**
 * Kept in memory only while the player holds an open event stream, and ignored otherwise. The server resolves the title itself. A track it cannot serve is reported as no track, because it could not be transferred. Other players receive a players.updated event.
 */
export type put_UpdatePlaybackPresence = {
      method: "PUT",
      path: "/api/v1/playback/presence",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header:  { "X-Sonar-Playback-Player": string, "X-Sonar-CSRF"?: string },
        
        body:  Schemas.PlaybackPresenceRequest,
          }
      responses: {204: unknown,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The caller must be the source or the destination, otherwise 403 playback_player_forbidden. Called by the destination, the handoff is immediately pending and the source must confirm. Called by the source, the answer is an offer reserved for the destination, which must request it before the source stops. Both expire after 15 seconds and are visible only to the two players. An active offer of the same source is reused. A repeated call by the destination returns the same pending request, or the granted handoff when the source confirmed it less than 15 seconds ago and has not resumed playback. Another pending handoff involving either player answers 409 handoff_in_progress. A disconnected peer answers 409 handoff_source_unavailable or handoff_destination_unavailable. Unknown players and players of other accounts answer 404 playback_player_not_found.
 */
export type post_StartPlaybackTransfer = {
      method: "POST",
      path: "/api/v1/playback/transfers",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header:  { "X-Sonar-Playback-Player": string, "X-Sonar-CSRF"?: string },
        
        body:  Schemas.StartPlaybackTransferRequest,
          }
      responses: {200: Schemas.PlaybackTransfer,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Lists only unexpired offers from players with valid sessions in the offered state, excluding the calling player and offers reserved for one destination. Pages are ordered by offer ID descending. No proof, pending request or snapshot is listed.
 */
export type get_ListPlaybackOffers = {
      method: "GET",
      path: "/api/v1/playback/offers",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number, offset: number }>,
        
        header:  { "X-Sonar-Playback-Player": string },
        
        
          }
      responses: {200: Schemas.PlaybackOfferList,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * A player may have at most one offered or pending offer. Repeating while offered returns the same ID, version and deadline. Repeating while pending answers 409 handoff_in_progress. A new offer expires 60 seconds after creation. Its control version starts at 1 and is scoped to the offer ID. No track, queue or position is published at this step.
 */
export type post_CreatePlaybackOffer = {
      method: "POST",
      path: "/api/v1/playback/offers",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header:  { "X-Sonar-Playback-Player": string, "X-Sonar-CSRF"?: string },
        
        
          }
      responses: {200: Schemas.PlaybackOffered,
201: Schemas.PlaybackOffered,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * An offered handoff is visible to the account unless it is reserved for one destination. After a request or a reservation, only its source and destination can read it. An expired offer that never received a request is visible only to the source. Unknown offers, other accounts and nonparticipants in a restricted state answer 404 handoff_not_found. Terminal outcomes are retained for 24 hours from the grant or effective expiry, then all reads and replays answer 404 handoff_not_found.
 */
export type get_GetPlaybackHandoff = {
      method: "GET",
      path: "/api/v1/playback/offers/{offerId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { offerId: Schemas.Uuid },
        header:  { "X-Sonar-Playback-Player": string },
        
        
          }
      responses: {200: Schemas.PlaybackHandoff,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The caller must be another player of the same account. Atomically associates one destination with the offer. Its deadline becomes the earlier of the offer deadline and 15 seconds after the request, using the server clock. A replay by that destination with the original version returns the current outcome without changing the deadline. For other requests an expired offer answers 409 handoff_expired. A self-request, stale version or competing destination answers 409 handoff_conflict. An offered source whose session is no longer valid answers 409 handoff_source_unavailable. Unknown offers and other accounts answer 404 handoff_not_found.
 */
export type post_RequestPlaybackHandoff = {
      method: "POST",
      path: "/api/v1/playback/offers/{offerId}/request",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { offerId: Schemas.Uuid },
        header:  { "X-Sonar-Playback-Player": string, "X-Sonar-CSRF"?: string },
        
        body:  Schemas.RequestPlaybackHandoffRequest,
          }
      responses: {200: Schemas.RequestedPlaybackHandoff,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Only the registered source may confirm after stopping its audio and fencing further playback for that offer. The server verifies both player bindings, account, request ID, unexpired deadline and original version in the same transaction that saves the snapshot and advances the version. If the destination session is revoked, the first confirmation answers 409 handoff_destination_unavailable. The request keeps its original destination until it expires and cannot be reassigned. A committed replay with the same source, request ID, original version and structurally equal snapshot returns the stored attribution without rechecking the deadline, tracks or destination session. It still requires a valid source proof. An expired pending request answers 409 handoff_expired. Other state, request, version or replay mismatches answer 409 handoff_conflict. A same-account player other than the source receives 403 playback_player_forbidden. Unknown offers and other accounts receive 404 handoff_not_found. A deadline reached is expired, not pending.
 */
export type put_ConfirmPlaybackHandoff = {
      method: "PUT",
      path: "/api/v1/playback/offers/{offerId}/confirmation",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { offerId: Schemas.Uuid },
        header:  { "X-Sonar-Playback-Player": string, "X-Sonar-CSRF"?: string },
        
        body:  Schemas.ConfirmPlaybackHandoffRequest,
          }
      responses: {200: Schemas.PlaybackGranted,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
export type post_SendPlaybackRemoteCommand = {
      method: "POST",
      path: "/api/v1/playback/offers/{offerId}/command",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { offerId: Schemas.Uuid },
        header:  { "X-Sonar-Playback-Player": string, "X-Sonar-CSRF"?: string },
        
        body:  Schemas.PlaybackRemoteCommandRequest,
          }
      responses: {202: Schemas.PlaybackRemoteCommandAck,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
export type get_StreamPlaybackEvents = {
      method: "GET",
      path: "/api/v1/playback/events",
      requestFormat: "json",
      responseFormat: "sse",
      parameters: {
            
        
        header:  { "X-Sonar-Playback-Player": string },
        
        
          }
      responses: {200: ReadableStream<Uint8Array>,
401: Schemas.Problem,
403: Schemas.Problem,
500: Schemas.Problem,
},
      
    }
/**
 * Serves the original file or an AAC/Opus transcode. Answers 206 for a satisfiable `Range`, 200 otherwise. A strong ETag covers the file and the transcode parameters; an unsatisfiable range answers 416 with `Content-Range: bytes *\/<total>`.
 */
export type get_StreamTrack = {
      method: "GET",
      path: "/api/v1/stream/{trackId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ format: ("original" | "aac" | "opus"), maxBitrate: number, timeOffset: number }>,
        path:  { trackId: Schemas.Uuid },
        header?:  Partial<{ Range: string, "If-None-Match": string }>,
        
        
          }
      responses: {200: Blob,
206: Blob,
304: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
416: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
503: Schemas.Problem,
},
      responseHeaders: {200: { "Accept-Ranges": "bytes", ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
206: { "Accept-Ranges": "bytes", "Content-Range": string, ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
304: { ETag: string },
416: { "Content-Range": string },
429: { "Retry-After": number },
},
    }
/**
 * Returns the same headers as `GET /stream/{trackId}`, including `Accept-Ranges` and `ETag`, with an empty body.
 */
export type head_HeadTrack = {
      method: "HEAD",
      path: "/api/v1/stream/{trackId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ format: ("original" | "aac" | "opus"), maxBitrate: number, timeOffset: number }>,
        path:  { trackId: Schemas.Uuid },
        header?:  Partial<{ Range: string, "If-None-Match": string }>,
        
        
          }
      responses: {200: unknown,
206: unknown,
304: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
416: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
503: Schemas.Problem,
},
      responseHeaders: {200: { "Accept-Ranges": "bytes", ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
206: { "Accept-Ranges": "bytes", ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
304: { ETag: string },
416: { "Content-Range": string },
429: { "Retry-After": number },
},
    }
/**
 * Serves the original file with `Content-Disposition: attachment`. Honours byte ranges exactly like the stream endpoint and answers 206 for a satisfiable `Range`.
 */
export type get_DownloadTrack = {
      method: "GET",
      path: "/api/v1/download/{trackId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { trackId: Schemas.Uuid },
        header?:  Partial<{ Range: string, "If-None-Match": string }>,
        
        
          }
      responses: {200: Blob,
206: Blob,
304: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
416: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
503: Schemas.Problem,
},
      responseHeaders: {200: { "Content-Disposition": string, "Accept-Ranges": "bytes", ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
206: { "Content-Disposition": string, "Accept-Ranges": "bytes", "Content-Range": string, ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
304: { ETag: string },
416: { "Content-Range": string },
429: { "Retry-After": number },
},
    }
/**
 * Returns derived cover bytes. The cache is derived from source files, never a source of truth. Send `Accept: application/json` to get the `Cover` metadata instead of the image, mainly for cache validation.
 */
export type get_GetCover = {
      method: "GET",
      path: "/api/v1/cover/{kind}/{coverId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { kind: Schemas.CoverKind, coverId: Schemas.Uuid },
        header?:  Partial<{ "If-None-Match": string }>,
        
        
          }
      responses: {200: Schemas.Cover,
304: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {200: { ETag: string, "Cache-Control": string },
304: { ETag: string },
429: { "Retry-After": number },
},
    }
/**
 * Uses only the current authenticated account's listening signal and the local library. The week starts Monday at 00:00:00 UTC. No pagination or account parameter. Tracks the account rated 1 or 2 are left out; those rated 4 or 5 weigh twice. Identical inputs produce the same order within the week. Library or tag edits and backdated plays may update the result. No play, playlist or favorite is written.
 */
export type get_GetWeeklyMix = {
      method: "GET",
      path: "/api/v1/mixes/weekly",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.WeeklyMix,
401: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {200: { "Cache-Control": "private, no-store" },
429: { "Retry-After": number },
},
    }
/**
 * Ranks owned, non-missing tracks by external signals: ListenBrainz collaborative filtering for the linked ListenBrainz account, then ListenBrainz Labs similar recordings seeded on the account's most played tracks that carry a MusicBrainz recording ID. MusicBrainz only resolves identities; it is never a recommender. Tracks played by the account in the last 28 days are excluded and no track repeats. Tracks the account rated 1 or 2 are neither seeds nor results. Items are ordered best first from source 1 then source 2, so scores are not exposed. No play, playlist or favorite is written. An unreachable source is skipped; the request fails only when every source it queried failed.
 */
export type get_GetRecommendations = {
      method: "GET",
      path: "/api/v1/recommendations",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number }>,
        
        
        
        
          }
      responses: {200: Schemas.Recommendations,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
503: Schemas.Problem,
},
      responseHeaders: {200: { "Cache-Control": "private, no-store" },
429: { "Retry-After": number },
},
    }
/**
 * Read-only remote search. Nothing is downloaded or queued; acquisition is always an explicit POST.
 */
export type get_DiscoverSearch = {
      method: "GET",
      path: "/api/v1/discover/search",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query:  { q: string, providers?: Array<Schemas.AcquisitionProvider>, limit?: number, offset?: number },
        
        
        
        
          }
      responses: {200: Schemas.DiscoverResultList,
400: Schemas.Problem,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Queries the Discogs database with structured filters and marks items already present in the local library (`ownedId`). Requires a configured Discogs personal access token (`SONAR_DISCOGS_TOKEN` or stored integration settings); answers `503` with `code=provider_unavailable` otherwise, or `503` with `code=provider_disabled` when Discogs search is disabled.
 */
export type get_DiscoverDiscogs = {
      method: "GET",
      path: "/api/v1/discover/discogs",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ q: string, genre: string, style: string, year: string, label: string, type: ("master" | "release" | "artist"), limit: number }>,
        
        
        
        
          }
      responses: {200: Schemas.DiscogsDiscoverResponse,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
503: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Explicit acquisition only. Answers 202 with `{requestId, jobId}`. When the track already exists (ISRC, MBID or audio hash) it answers 200 with `errorCode: duplicate` and the existing `trackId`, without creating a job. When the same provider item is already being acquired it answers 202 with the running request and job. `Idempotency-Key` replays the same response for 24 h. Owner only.
 */
export type post_CreateAcquisitionRequest = {
      method: "POST",
      path: "/api/v1/acquisition/requests",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string, "Idempotency-Key": string }>,
        
        body:  Schemas.AcquisitionCreateRequest,
          }
      responses: {200: Schemas.AcquisitionDuplicate,
202: Schemas.AcquisitionAccepted,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. The list spans every account; a member answers 403.
 */
export type get_ListAcquisitionRequests = {
      method: "GET",
      path: "/api/v1/acquisition/requests",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ status: Schemas.AcquisitionStatus, provider: Schemas.AcquisitionProvider, sort: ("createdAt" | "-createdAt" | "updatedAt" | "-updatedAt"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.AcquisitionRequestList,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only; a member answers 403 without the request data.
 */
export type get_GetAcquisitionRequest = {
      method: "GET",
      path: "/api/v1/acquisition/requests/{requestId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { requestId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.AcquisitionRequest,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Allowed from `queued`, `resolving` and `downloading`. A terminal request answers 409 `invalid_state`. Owner only.
 */
export type post_CancelAcquisitionRequest = {
      method: "POST",
      path: "/api/v1/acquisition/requests/{requestId}/cancel",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { requestId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.AcquisitionRequest,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Fills the ephemeral LRU cache from the provider, then streams it with byte ranges. Nothing enters the library. Answers 409 `not_acquired` when the provider refuses and 504 `provider_timeout` when it does not answer in time.
 */
export type get_StreamRemoteTrack = {
      method: "GET",
      path: "/api/v1/stream/remote/{provider}/{providerId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { provider: Schemas.AcquisitionProvider, providerId: string },
        header?:  Partial<{ Range: string, "If-None-Match": string }>,
        
        
          }
      responses: {200: Blob,
206: Blob,
304: unknown,
401: Schemas.Problem,
404: Schemas.Problem,
409: Schemas.Problem,
416: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
504: Schemas.Problem,
},
      responseHeaders: {200: { "Accept-Ranges": "bytes", ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
206: { "Accept-Ranges": "bytes", "Content-Range": string, ETag: string, "Cache-Control": string, "Content-Length": number, "Content-Type": string },
304: { ETag: string },
416: { "Content-Range": string },
429: { "Retry-After": number },
},
    }
/**
 * The cache is a bounded LRU of non-owned tracks, never part of the library. Owner only.
 */
export type get_ListCache = {
      method: "GET",
      path: "/api/v1/cache",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ provider: Schemas.AcquisitionProvider, sort: ("lastAccessedAt" | "-lastAccessedAt" | "sizeBytes" | "-sizeBytes" | "expiresAt" | "-expiresAt"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.CacheList,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Deletes cached remote entries and their files. The library is never touched. Owner only.
 */
export type delete_PurgeCache = {
      method: "DELETE",
      path: "/api/v1/cache",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ provider: Schemas.AcquisitionProvider }>,
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.CachePurgeResult,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The client reports once the server threshold is reached (50 percent of the duration or 4 minutes, whichever first). A `Play` is created even when the threshold is not reached, but the request answers 422 `below_threshold` and nothing is delivered. Delivery failures keep `scrobbled=false` and are retried; no scrobble is silently lost.
 */
export type post_CreateScrobble = {
      method: "POST",
      path: "/api/v1/scrobbles",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.ScrobbleRequest,
          }
      responses: {201: Schemas.Play,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * `from` and `to` are RFC 3339 instants and filter on `playedAt`.
 */
export type get_ListScrobbles = {
      method: "GET",
      path: "/api/v1/scrobbles",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ trackId: Schemas.Uuid, from: Schemas.Timestamp, to: Schemas.Timestamp, sort: ("playedAt" | "-playedAt"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.PlayList,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Never returns tokens, secrets or provider credentials.
 */
export type get_GetScrobblingSettings = {
      method: "GET",
      path: "/api/v1/settings/scrobbling",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.ScrobblingStatus,
401: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * `listenbrainzToken` is write-only: sending `null` clears it, sending a string replaces it. The response is the same safe status object and never echoes the token. Last.fm credentials stay in server env.
 */
export type patch_UpdateScrobblingSettings = {
      method: "PATCH",
      path: "/api/v1/settings/scrobbling",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string, "If-Unmodified-Since": string }>,
        
        body:  Schemas.ScrobbleSettingsUpdate,
          }
      responses: {200: Schemas.ScrobblingStatus,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Resets the retry backoff on undelivered outbox entries for the current user and triggers immediate delivery across all connected services.
 */
export type post_RetryPendingScrobbles = {
      method: "POST",
      path: "/api/v1/settings/scrobbling/retry",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.ScrobbleRetryResult,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Returns the Last.fm authorization URL. A pending request is kept server-side per user. No body.
 */
export type post_StartLastfmAuth = {
      method: "POST",
      path: "/api/v1/lastfm/auth/start",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.LastfmStart,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Exchanges the Last.fm token for a session key and links the current user. Answers 422 `invalid_token` for an unknown or expired token.
 */
export type post_FinishLastfmAuth = {
      method: "POST",
      path: "/api/v1/lastfm/auth/finish",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.LastfmFinish,
          }
      responses: {200: Schemas.ScrobblingStatus,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Removes the stored Last.fm session for the current user. Answers 404 when no connection exists.
 */
export type delete_DisconnectLastfm = {
      method: "DELETE",
      path: "/api/v1/lastfm/connection",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Every service declared by an installed plugin, with the current user's connection state. A connected service whose plugin is no longer installed is listed with `available` false so it can be disconnected. Credentials are never returned.
 */
export type get_ListScrobblers = {
      method: "GET",
      path: "/api/v1/settings/scrobblers",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.ScrobblerList,
401: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Checks the credentials with the service, then stores them encrypted, replacing any previous connection. A password is exchanged for a session and never stored. Scrobbles are sent only while the scrobbling master switch is on. For a self-hosted service only the owner may send `address` (403 `address_owner_only`); without it the owner's address is used (422 `scrobbler_address_required` when there is none). Answers 422 `invalid_address` for an address that is not allowed, 422 `scrobbler_refused` when the service refuses the credentials, 422 `scrobbler_unreachable` when it does not answer as expected, 422 `invalid_body` when a required field is missing and 404 for an unknown service.
 */
export type put_ConnectScrobbler = {
      method: "PUT",
      path: "/api/v1/settings/scrobblers/{pluginId}/{scrobblerId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { pluginId: string, scrobblerId: string },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.ScrobblerConnect,
          }
      responses: {200: Schemas.Scrobbler,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Removes the stored credentials and the scrobbles still waiting for this service. Plays are kept. Answers 404 when the user is not connected.
 */
export type delete_DisconnectScrobbler = {
      method: "DELETE",
      path: "/api/v1/settings/scrobblers/{pluginId}/{scrobblerId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { pluginId: string, scrobblerId: string },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The theme and the interface language follow the account, so every browser it signs in from applies the same ones. Each is null until the account picks one.
 */
export type get_GetAppearanceSettings = {
      method: "GET",
      path: "/api/v1/settings/appearance",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.AppearanceSettings,
401: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * An omitted field keeps its stored value and `null` clears it. The server stores the theme id without resolving it, because plugin themes come and go; the client falls back to its default theme when the id is unknown.
 */
export type put_UpdateAppearanceSettings = {
      method: "PUT",
      path: "/api/v1/settings/appearance",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.AppearanceUpdate,
          }
      responses: {200: Schemas.AppearanceSettings,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Never returns the password. `configured` is false until a password is generated.
 */
export type get_GetSubsonicSettings = {
      method: "GET",
      path: "/api/v1/settings/subsonic",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.SubsonicSettings,
401: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Generates a random password, replaces any previous one and returns it once. The previous password stops working immediately. The same value authenticates `/rest` requests with `t`+`s`, `p` or `apiKey`. No body.
 */
export type put_RotateSubsonicPassword = {
      method: "PUT",
      path: "/api/v1/settings/subsonic",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.SubsonicPassword,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Idempotent. Answers 204 whether or not a password existed.
 */
export type delete_RevokeSubsonicPassword = {
      method: "DELETE",
      path: "/api/v1/settings/subsonic",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Values come from the server environment, else from what the owner stored with the PUT operations below; the environment always wins. Never returns a key or a secret. Probes Lidarr with `GET /api/v1/system/status` and its root folder; a failed probe answers 200 with `state: unreachable`.
 */
export type get_GetIntegrationsStatus = {
      method: "GET",
      path: "/api/v1/settings/integrations",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.IntegrationsStatus,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Probes Lidarr with the given values before storing them: a failed probe answers 422 `lidarr_unreachable` and stores nothing. An omitted `apiKey` keeps the stored key. The key is encrypted with `SONAR_SECRET`. Answers 409 `integration_pinned` when `SONAR_LIDARR_URL` is set.
 */
export type put_UpdateLidarrSettings = {
      method: "PUT",
      path: "/api/v1/settings/integrations/lidarr",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.LidarrSettingsUpdate,
          }
      responses: {200: Schemas.IntegrationsStatus,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Answers 409 `integration_pinned` when `SONAR_LIDARR_URL` is set.
 */
export type delete_ClearLidarrSettings = {
      method: "DELETE",
      path: "/api/v1/settings/integrations/lidarr",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.IntegrationsStatus,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Both values are encrypted with `SONAR_SECRET`. They are checked when an account first connects to Last.fm. Answers 409 `integration_pinned` when a Last.fm variable is set in the server environment.
 */
export type put_UpdateLastfmSettings = {
      method: "PUT",
      path: "/api/v1/settings/integrations/lastfm",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.LastfmSettingsUpdate,
          }
      responses: {200: Schemas.IntegrationsStatus,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Answers 409 `integration_pinned` when a Last.fm variable is set in the server environment.
 */
export type delete_ClearLastfmSettings = {
      method: "DELETE",
      path: "/api/v1/settings/integrations/lastfm",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.IntegrationsStatus,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Never echoes the token in responses. Answers 409 `integration_pinned` when `SONAR_DISCOGS_TOKEN` is set in the server environment.
 */
export type put_UpdateDiscogsSettings = {
      method: "PUT",
      path: "/api/v1/settings/integrations/discogs",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.DiscogsSettingsUpdate,
          }
      responses: {200: Schemas.IntegrationsStatus,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Answers 409 `integration_pinned` when `SONAR_DISCOGS_TOKEN` is set in the server environment.
 */
export type delete_ClearDiscogsSettings = {
      method: "DELETE",
      path: "/api/v1/settings/integrations/discogs",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.IntegrationsStatus,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Takes effect on the next search without restarting the server. Answers 409 `integration_pinned` when `SONAR_SEARCH_PROVIDERS` or `SONAR_MUSICBRAINZ_CONTACT` is set in the server environment.
 */
export type put_UpdateSearchSettings = {
      method: "PUT",
      path: "/api/v1/settings/integrations/search",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.SearchSettingsUpdate,
          }
      responses: {200: Schemas.IntegrationsStatus,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Answers 409 `integration_pinned` when a search variable is set in the server environment.
 */
export type delete_ClearSearchSettings = {
      method: "DELETE",
      path: "/api/v1/settings/integrations/search",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.IntegrationsStatus,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Validates both URLs as https or local http origins without credentials. Answers 409 `integration_pinned` when a ListenBrainz or recommendations environment variable is set.
 */
export type put_UpdateListenbrainzSettings = {
      method: "PUT",
      path: "/api/v1/settings/integrations/listenbrainz",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.ListenbrainzSettingsUpdate,
          }
      responses: {200: Schemas.IntegrationsStatus,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Answers 409 `integration_pinned` when a ListenBrainz or recommendations environment variable is set.
 */
export type delete_ClearListenbrainzSettings = {
      method: "DELETE",
      path: "/api/v1/settings/integrations/listenbrainz",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.IntegrationsStatus,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Takes effect on the next lyrics lookup without restarting. Answers 409 `integration_pinned` when `SONAR_LYRICS_OFFLINE` is set.
 */
export type put_UpdateLyricsSettings = {
      method: "PUT",
      path: "/api/v1/settings/integrations/lyrics",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.LyricsSettingsUpdate,
          }
      responses: {200: Schemas.IntegrationsStatus,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Answers 409 `integration_pinned` when `SONAR_LYRICS_OFFLINE` is set.
 */
export type delete_ClearLyricsSettings = {
      method: "DELETE",
      path: "/api/v1/settings/integrations/lyrics",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.IntegrationsStatus,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Never returns a token value.
 */
export type get_ListApiTokens = {
      method: "GET",
      path: "/api/v1/settings/api-tokens",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.ApiTokenList,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Returns the token once; only its hash is stored. An account keeps at most 50 tokens (409 `api_token_limit`). Changing or resetting the account password revokes all of them. With a session, a `full` token requires `currentPassword`: 422 `invalid_body` when missing, 401 `invalid_credentials` when wrong, 429 after too many attempts. A token created with another token is its child: it expires with it at the latest, is revoked with it, and stays inside its networks (422 `invalid_body` otherwise). A token created with `SONAR_API_TOKEN` dies when that key changes or loses the access the token has.
 */
export type post_CreateApiToken = {
      method: "POST",
      path: "/api/v1/settings/api-tokens",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.ApiTokenCreate,
          }
      responses: {201: Schemas.ApiTokenCreated,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Also revokes the tokens created with it. 404 `api_token_not_found` for an unknown token or one of another account.
 */
export type delete_RevokeApiToken = {
      method: "DELETE",
      path: "/api/v1/settings/api-tokens/{tokenId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { tokenId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Newest first. Events are kept 365 days and cannot be deleted or edited.
 */
export type get_ListSecurityEvents = {
      method: "GET",
      path: "/api/v1/settings/security-events",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.SecurityEventList,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * `events` holds at most 50 unseen events of kind `token_created`, `token_new_address` or `token_refused_address`, newest first. `expiringTokens` holds the live tokens that expire within 7 days, soonest first.
 */
export type get_GetSecurityAlerts = {
      method: "GET",
      path: "/api/v1/settings/security-alerts",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.SecurityAlerts,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Session only, so that a stolen token cannot hide the alert it caused. The events stay in the log. An unknown, foreign or already seen event is ignored.
 */
export type post_MarkSecurityAlertsSeen = {
      method: "POST",
      path: "/api/v1/settings/security-alerts/seen",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header:  { "X-Sonar-CSRF": string },
        
        body:  Schemas.SecurityAlertsSeen,
          }
      responses: {204: unknown,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Never returns the key.
 */
export type get_GetServerKey = {
      method: "GET",
      path: "/api/v1/settings/server-key",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.ServerKey,
401: Schemas.Problem,
403: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Takes effect on the next request and revokes the personal tokens created with the key whose scope exceeds the new access. 409 `server_key_not_configured` without a key, 422 `invalid_body` above `maxAccess`.
 */
export type put_UpdateServerKey = {
      method: "PUT",
      path: "/api/v1/settings/server-key",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.ServerKeyUpdate,
          }
      responses: {200: Schemas.ServerKey,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Plugins are trusted local modules loaded by the server from `SONAR_PLUGINS_DIR`. The list is safe to display: it never contains code.
 */
export type get_ListPlugins = {
      method: "GET",
      path: "/api/v1/plugins",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.PluginList,
401: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Actions are declared by the plugin manifest and executed in-process. The body is free-form `input`, validated by the plugin, not the server. The server requires the owner account for every action because plugin state can be shared across accounts.
 */
export type post_RunPluginAction = {
      method: "POST",
      path: "/api/v1/plugins/{pluginId}/actions/{action}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { pluginId: string, action: string },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.PluginActionRequest,
          }
      responses: {200: Schemas.PluginActionResult,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only. Accepts captured ytmusicapi headers or a Takeout path, not both. Answers 202 with `{importId, jobId}`. Nothing is acquired automatically; unresolved entries land in the report.
 */
export type post_ImportYtmusic = {
      method: "POST",
      path: "/api/v1/imports/ytmusic",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.ImportRequest,
          }
      responses: {202: Schemas.ImportAccepted,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
409: Schemas.Problem,
413: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only; a member answers 403.
 */
export type get_ListImports = {
      method: "GET",
      path: "/api/v1/imports",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ status: Schemas.JobState, source: Schemas.ImportSource, sort: ("createdAt" | "-createdAt"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.ImportList,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only; a member answers 403 without the report. Includes stats and unresolved entries with their reason. Tags created by the import are `custom/legacy-ytmusic` and `custom/legacy-playlist-<slug>`.
 */
export type get_GetImport = {
      method: "GET",
      path: "/api/v1/imports/{importId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { importId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.ImportReport,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only; a member answers 403. Polling is supported and tested; SSE would be additive and is not part of v1.
 */
export type get_ListJobs = {
      method: "GET",
      path: "/api/v1/jobs",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ state: Schemas.JobState, kind: Schemas.JobKind, sort: ("createdAt" | "-createdAt" | "startedAt" | "-startedAt" | "finishedAt" | "-finishedAt"), limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.JobList,
401: Schemas.Problem,
403: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Owner only; a member answers 403 without the job data.
 */
export type get_GetJob = {
      method: "GET",
      path: "/api/v1/jobs/{jobId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { jobId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.Job,
401: Schemas.Problem,
403: Schemas.Problem,
404: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * List only open rooms hosted by the caller, open rooms where the caller is the accepted guest, and unexpired pending invitations bound to the caller. There is one record per qualifying room or incoming invitation. Incoming pending invitations do not reveal a room ID. Hosted rooms show their invitation ID if it is pending and unexpired or has an active guest. A pending ID says nothing about whether a recipient was bound. Filter by caller access before computing `total` or applying pagination. Sort by room creation time descending, then by the record's room ID or pending invitation ID in ascending lexical order. This list contains no queue or playback state.
 */
export type get_ListMyRooms = {
      method: "GET",
      path: "/api/v1/rooms",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.MyRooms,
400: Schemas.Problem,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The caller is the host. The room starts with an empty upcoming queue at version 1. Its one invitation can admit one guest. Its expiry is one hour after creation. The host shares the invitation ID privately out of band. Creating or previewing an invitation does not join the room. The recipient lookup matches the username case-insensitively, like login; usernames are unique without regard to case, so the match is never ambiguous. An unknown, inactive or self recipient creates the same 201 response but binds no recipient, including if the username later becomes valid. Never expose the lookup outcome to the host before an eligible recipient accepts. The host may close the room and start a different room to invite another account.
 */
export type post_CreateRoom = {
      method: "POST",
      path: "/api/v1/rooms",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.SocialRecipient,
          }
      responses: {201: Schemas.RoomCreated,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Only the host and the accepted guest can read an open room. Poll this operation about every 3 seconds while the room is visible, and fetch a full snapshot after reconnecting. A path value that is not a UUIDv7 answers 404 like any unknown room. Apply only the latest request for this room so an older response cannot restore outdated membership. On 401 or 404, stop polling and discard the snapshot. No event stream is provided. The host plays on its local device. No audio state, host device election, guest audio, remote control or P4 association is part of the room.
 */
export type get_GetRoom = {
      method: "GET",
      path: "/api/v1/rooms/{roomId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { roomId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.Room,
400: Schemas.Problem,
401: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Only the host and accepted guest can edit the upcoming queue. Before starting an entry locally, the host claims the first upcoming entry with a `claim` edit, which removes it from the queue. Only the host can claim, and only the first entry; a guest claim answers 403 `forbidden`. Start playback at most once for that intent, after a successful response. A replay is not a new instruction to play. This does not edit the personal queue or any playlist.
 * A body that does not match the schema, or a missing or malformed `Idempotency-Key`, answers 400 `invalid_request`.
 * Check the session, CSRF, current membership and request shape before checking the idempotency key. A key is scoped to the account, room and this operation. For at least 24 hours after a successful commit, the same parsed body (including expectedVersion) replays 204 without a write, even if the current version or available tracks changed. A different body with that key returns 409 `idempotency_key_reused`, before checking the version. An unauthorized caller cannot replay a success.
 * For a new key, compare expectedVersion to the current queue version. On a mismatch return 409 `room_queue_stale`. Validate the edit against the current queue and available tracks. Check authorization, version, cap and apply the edit and record its success atomically. Increment the queue version exactly once for each new successful edit, even a move that leaves the order unchanged. A failure changes nothing and does not reserve the key. Concurrent duplicates produce one write. Reuse an identical request only within the replay window. After a conflict, fetch the latest snapshot and use a new key for a new edit.
 */
export type patch_MutateRoomQueue = {
      method: "PATCH",
      path: "/api/v1/rooms/{roomId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { roomId: Schemas.Uuid },
        header:  { "X-Sonar-CSRF"?: string, "Idempotency-Key": string },
        
        body:  Schemas.RoomQueueMutation,
          }
      responses: {204: unknown,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
409: (Schemas.Problem & Partial<{ code: ("idempotency_key_reused" | "room_queue_stale" | "room_queue_full" | "room_queue_version_exhausted") }>),
413: Schemas.Problem,
422: (Schemas.Problem & Partial<{ code: ("room_track_unavailable" | "room_queue_entry_invalid") }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Closure invalidates the invitation and removes all room read and edit access in one transition. It does not control any local player. Later requests, including repeated closure, return 404. A guest cannot close the room, receives 404 like any caller without this operation, and leaves by deleting the invitation instead.
 */
export type delete_CloseRoom = {
      method: "DELETE",
      path: "/api/v1/rooms/{roomId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { roomId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Only the host and the bound recipient can preview the pending, unexpired invitation. It reveals neither the room ID nor its queue. A preview is not acceptance. There is no difference in the host's pending preview whether or not a recipient was bound.
 */
export type get_GetRoomInvitation = {
      method: "GET",
      path: "/api/v1/room-invitations/{invitationId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { invitationId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.SocialInvitation,
400: Schemas.Problem,
401: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The host can cancel an unexpired invitation or remove its guest. Only the accepted guest can leave. A pending recipient can ignore the invitation, but cannot change a state visible to the host before acceptance. Cancellation, removal and departure invalidate the invitation permanently and remove guest access atomically. The room and queue remain open to the host. Guest access cannot be restored in this room. Later requests to remove the same invitation return 404.
 */
export type delete_RevokeRoomInvitation = {
      method: "DELETE",
      path: "/api/v1/room-invitations/{invitationId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { invitationId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Only the bound recipient can accept a pending, unexpired invitation for an open room. Acceptance grants guest access in one atomic transition. The acceptance deadline does not expire an active membership. Repeating the PUT as the same still-authorized guest returns the same room ID. After revocation or closure it returns 404 and must not restore access. This operation does not consent to a taste blend.
 */
export type put_AcceptRoomInvitation = {
      method: "PUT",
      path: "/api/v1/room-invitations/{invitationId}/acceptance",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { invitationId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {200: Schemas.RoomJoined,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * List only active blends between the caller and another consenting account, unexpired pending invitations sent by the caller, and unexpired pending invitations bound to the caller. Outgoing pending records do not identify or indicate a bound recipient. No record includes favorites, available signal, score or selection. Filter by caller access before computing `total` or applying pagination. Sort by creation time descending, then by blend ID in ascending lexical order.
 */
export type get_ListMyTasteBlends = {
      method: "GET",
      path: "/api/v1/taste-blends",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            query?:  Partial<{ limit: number, offset: number }>,
        
        
        
        
          }
      responses: {200: Schemas.MyTasteBlends,
400: Schemas.Problem,
401: Schemas.Problem,
422: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * This action records only the sender's explicit consent. Both accounts consent independently to use their current available favorites and see the resulting selection and aggregate score. Those outputs can reveal preferences even without raw favorites. Explain that before each action. Room membership never implies consent. The invitation expires after one hour if not accepted. The sender shares its ID privately out of band. Use the same case-insensitive username lookup and non-disclosing creation response as for rooms. An unbound invitation cannot later acquire a recipient.
 */
export type post_InviteTasteBlend = {
      method: "POST",
      path: "/api/v1/taste-blends",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        body:  Schemas.SocialRecipient,
          }
      responses: {201: Schemas.TasteBlendCreated,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
413: Schemas.Problem,
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Only the sender and bound recipient can preview a pending, unexpired invitation. It never includes signal, a score, or track IDs. The sender's pending preview does not indicate whether a recipient was bound.
 */
export type get_GetTasteBlendInvitation = {
      method: "GET",
      path: "/api/v1/taste-blends/{blendId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { blendId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.SocialInvitation,
400: Schemas.Problem,
401: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * The sender can cancel a pending, unexpired invitation. A pending recipient can ignore the invitation but has no consent to revoke. Either party can revoke an active blend. Revocation is terminal and ends access to future results for both accounts. It cannot retract results already received. A repeat DELETE returns 404. A new blend requires a new invitation and separate explicit consent from both accounts.
 */
export type delete_RevokeTasteBlend = {
      method: "DELETE",
      path: "/api/v1/taste-blends/{blendId}",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { blendId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Only the bound recipient can accept before expiry while the sender's consent is active. Acceptance records the recipient's consent atomically. An active blend does not expire at the acceptance deadline. An authorized repeat returns 204 while both consents are active. Expiry before acceptance or revocation returns 404 and cannot be reversed by a retry.
 */
export type put_AcceptTasteBlend = {
      method: "PUT",
      path: "/api/v1/taste-blends/{blendId}/acceptance",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { blendId: Schemas.Uuid },
        header?:  Partial<{ "X-Sonar-CSRF": string }>,
        
        
          }
      responses: {204: unknown,
400: Schemas.Problem,
401: Schemas.Problem,
403: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Only the two accounts can read the result, and only while both consents are active. Read both consents and both accounts' current distinct available library favorites from the same consistent snapshot. A read after revocation commits returns 404, never a saved result. A track is available if it is playable from the current shared library, without consulting a remote provider or a personal cache. No score or tracks are returned if either account has fewer than five such favorites.
 * With enough signal, score the two sets by Jaccard similarity, multiplied by 100 and rounded to the nearest integer (ties round up). Take the two lowest track IDs from the intersection and from each exclusive set, using lexical order. If a set has fewer than two tracks, take only what it has. Do not fill the unused slots from other sets. Sort the selected IDs together in ascending lexical order. Return at most six unique tracks. At most four can come from either account's set of at least five available favorites. The same sets produce the same result for both accounts, regardless of who invited whom. The result contains no favorite counts, per-account lists, attribution, favorite flags, or listening history. The aggregate score and selected tracks can still reveal preferences, especially across repeated reads after changes to either account's favorites.
 */
export type get_GetTasteBlendResult = {
      method: "GET",
      path: "/api/v1/taste-blends/{blendId}/result",
      requestFormat: "json",
      responseFormat: "json",
      parameters: {
            
        path:  { blendId: Schemas.Uuid },
        
        
        
          }
      responses: {200: Schemas.TasteBlendResult,
400: Schemas.Problem,
401: Schemas.Problem,
404: (Schemas.Problem & Partial<{ code: "not_found" }>),
429: Schemas.Problem,
500: Schemas.Problem,
},
      responseHeaders: {429: { "Retry-After": number },
},
    }
/**
 * Public. Answers 200 when `status` is `ok` and 503 when it is `degraded`; the body shape is the same.
 */
export type get_GetHealth = {
      method: "GET",
      path: "/health",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.Health,
503: Schemas.Health,
},
      
    }
/**
 * Public. `contract` is `v1` for this frozen contract.
 */
export type get_GetVersion = {
      method: "GET",
      path: "/version",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Schemas.Version,
},
      
    }
/**
 * Public. The served document must be identical to the frozen `openapi.yaml`.
 */
export type get_GetOpenapiDocument = {
      method: "GET",
      path: "/openapi.json",
      requestFormat: "json",
      responseFormat: "json",
      parameters: never,
      responses: {200: Record<string, unknown>,
},
      
    }

  // </Endpoints>
  }
  
  
     // <EndpointByMethod>
     export type EndpointByMethod = {
     get: {
           "/api/v1/auth/status": Endpoints.get_GetAuthStatus,
"/api/v1/auth/me": Endpoints.get_GetMe,
"/api/v1/users": Endpoints.get_ListUsers,
"/api/v1/library/stats": Endpoints.get_GetLibraryStats,
"/api/v1/library/paths": Endpoints.get_GetLibraryPaths,
"/api/v1/federation": Endpoints.get_GetFederation,
"/api/v1/federation/catalog": Endpoints.get_GetFederationCatalog,
"/api/v1/federation/stream/{trackId}": Endpoints.get_StreamFederationTrack,
"/api/v1/federation/covers/{coverId}": Endpoints.get_GetFederationCover,
"/api/v1/library/export": Endpoints.get_ExportLibrary,
"/api/v1/videos": Endpoints.get_ListVideos,
"/api/v1/videos/{videoId}/stream": Endpoints.get_StreamVideo,
"/api/v1/artists": Endpoints.get_ListArtists,
"/api/v1/artists/{artistId}": Endpoints.get_GetArtist,
"/api/v1/artists/{artistId}/overview": Endpoints.get_GetArtistOverview,
"/api/v1/artist-follows": Endpoints.get_ListArtistFollows,
"/api/v1/artist-follows/releases": Endpoints.get_ListFollowedReleases,
"/api/v1/albums": Endpoints.get_ListAlbums,
"/api/v1/albums/{albumId}": Endpoints.get_GetAlbum,
"/api/v1/tracks": Endpoints.get_ListTracks,
"/api/v1/tracks/{trackId}": Endpoints.get_GetTrack,
"/api/v1/annotations/{targetType}/{targetId}": Endpoints.get_GetAnnotation,
"/api/v1/tracks/{trackId}/similar": Endpoints.get_ListSimilarTracks,
"/api/v1/tracks/{trackId}/lyrics": Endpoints.get_GetTrackLyrics,
"/api/v1/shares": Endpoints.get_ListShareLinks,
"/api/v1/public/shares/{token}": Endpoints.get_GetPublicShare,
"/share/{token}": Endpoints.get_RenderPublicSharePage,
"/api/v1/search": Endpoints.get_Search,
"/api/v1/search/remote": Endpoints.get_SearchRemote,
"/api/v1/facets": Endpoints.get_ListFacets,
"/api/v1/tags": Endpoints.get_ListTags,
"/api/v1/tags/graph": Endpoints.get_GetTagGraph,
"/api/v1/tags/{tagId}": Endpoints.get_GetTag,
"/api/v1/tags/{tagId}/tracks": Endpoints.get_ListTagTracks,
"/api/v1/tracks/{trackId}/tags": Endpoints.get_GetTrackTags,
"/api/v1/albums/{albumId}/tags": Endpoints.get_GetAlbumTags,
"/api/v1/artists/{artistId}/tags": Endpoints.get_GetArtistTags,
"/api/v1/playlists": Endpoints.get_ListPlaylists,
"/api/v1/playlists/{playlistId}": Endpoints.get_GetPlaylist,
"/api/v1/playlists/{playlistId}/items": Endpoints.get_ListPlaylistItems,
"/api/v1/playlist-folders": Endpoints.get_ListPlaylistFolders,
"/api/v1/playlist-folders/{folderId}": Endpoints.get_GetPlaylistFolder,
"/api/v1/views": Endpoints.get_ListViews,
"/api/v1/playback/players": Endpoints.get_ListPlaybackPlayers,
"/api/v1/playback/offers": Endpoints.get_ListPlaybackOffers,
"/api/v1/playback/offers/{offerId}": Endpoints.get_GetPlaybackHandoff,
"/api/v1/playback/events": Endpoints.get_StreamPlaybackEvents,
"/api/v1/stream/{trackId}": Endpoints.get_StreamTrack,
"/api/v1/download/{trackId}": Endpoints.get_DownloadTrack,
"/api/v1/cover/{kind}/{coverId}": Endpoints.get_GetCover,
"/api/v1/mixes/weekly": Endpoints.get_GetWeeklyMix,
"/api/v1/recommendations": Endpoints.get_GetRecommendations,
"/api/v1/discover/search": Endpoints.get_DiscoverSearch,
"/api/v1/discover/discogs": Endpoints.get_DiscoverDiscogs,
"/api/v1/acquisition/requests": Endpoints.get_ListAcquisitionRequests,
"/api/v1/acquisition/requests/{requestId}": Endpoints.get_GetAcquisitionRequest,
"/api/v1/stream/remote/{provider}/{providerId}": Endpoints.get_StreamRemoteTrack,
"/api/v1/cache": Endpoints.get_ListCache,
"/api/v1/scrobbles": Endpoints.get_ListScrobbles,
"/api/v1/settings/scrobbling": Endpoints.get_GetScrobblingSettings,
"/api/v1/settings/scrobblers": Endpoints.get_ListScrobblers,
"/api/v1/settings/appearance": Endpoints.get_GetAppearanceSettings,
"/api/v1/settings/subsonic": Endpoints.get_GetSubsonicSettings,
"/api/v1/settings/integrations": Endpoints.get_GetIntegrationsStatus,
"/api/v1/settings/api-tokens": Endpoints.get_ListApiTokens,
"/api/v1/settings/security-events": Endpoints.get_ListSecurityEvents,
"/api/v1/settings/security-alerts": Endpoints.get_GetSecurityAlerts,
"/api/v1/settings/server-key": Endpoints.get_GetServerKey,
"/api/v1/plugins": Endpoints.get_ListPlugins,
"/api/v1/imports": Endpoints.get_ListImports,
"/api/v1/imports/{importId}": Endpoints.get_GetImport,
"/api/v1/jobs": Endpoints.get_ListJobs,
"/api/v1/jobs/{jobId}": Endpoints.get_GetJob,
"/api/v1/rooms": Endpoints.get_ListMyRooms,
"/api/v1/rooms/{roomId}": Endpoints.get_GetRoom,
"/api/v1/room-invitations/{invitationId}": Endpoints.get_GetRoomInvitation,
"/api/v1/taste-blends": Endpoints.get_ListMyTasteBlends,
"/api/v1/taste-blends/{blendId}": Endpoints.get_GetTasteBlendInvitation,
"/api/v1/taste-blends/{blendId}/result": Endpoints.get_GetTasteBlendResult,
"/health": Endpoints.get_GetHealth,
"/version": Endpoints.get_GetVersion,
"/openapi.json": Endpoints.get_GetOpenapiDocument
         },
post: {
           "/api/v1/auth/setup": Endpoints.post_SetupAccount,
"/api/v1/auth/login": Endpoints.post_Login,
"/api/v1/auth/logout": Endpoints.post_Logout,
"/api/v1/users": Endpoints.post_CreateUser,
"/api/v1/federation/grants": Endpoints.post_CreateFederationGrant,
"/api/v1/federation/peers": Endpoints.post_AddFederationPeer,
"/api/v1/federation/peers/{peerId}/sync": Endpoints.post_SyncFederationPeer,
"/api/v1/library/scan": Endpoints.post_StartScan,
"/api/v1/shares": Endpoints.post_CreateShareLink,
"/api/v1/tags": Endpoints.post_CreateTag,
"/api/v1/tags/{tagId}/aliases": Endpoints.post_AddTagAlias,
"/api/v1/tags/bulk": Endpoints.post_BulkTag,
"/api/v1/playlists": Endpoints.post_CreatePlaylist,
"/api/v1/playlists/{playlistId}/items": Endpoints.post_AddPlaylistItem,
"/api/v1/playlists/{playlistId}/resolve": Endpoints.post_ResolvePlaylist,
"/api/v1/playlists/{playlistId}/freeze": Endpoints.post_FreezePlaylist,
"/api/v1/playlist-folders": Endpoints.post_CreatePlaylistFolder,
"/api/v1/views": Endpoints.post_CreateView,
"/api/v1/query": Endpoints.post_RunQuery,
"/api/v1/playback/players": Endpoints.post_RegisterPlaybackPlayer,
"/api/v1/playback/transfers": Endpoints.post_StartPlaybackTransfer,
"/api/v1/playback/offers": Endpoints.post_CreatePlaybackOffer,
"/api/v1/playback/offers/{offerId}/request": Endpoints.post_RequestPlaybackHandoff,
"/api/v1/playback/offers/{offerId}/command": Endpoints.post_SendPlaybackRemoteCommand,
"/api/v1/acquisition/requests": Endpoints.post_CreateAcquisitionRequest,
"/api/v1/acquisition/requests/{requestId}/cancel": Endpoints.post_CancelAcquisitionRequest,
"/api/v1/scrobbles": Endpoints.post_CreateScrobble,
"/api/v1/settings/scrobbling/retry": Endpoints.post_RetryPendingScrobbles,
"/api/v1/lastfm/auth/start": Endpoints.post_StartLastfmAuth,
"/api/v1/lastfm/auth/finish": Endpoints.post_FinishLastfmAuth,
"/api/v1/settings/api-tokens": Endpoints.post_CreateApiToken,
"/api/v1/settings/security-alerts/seen": Endpoints.post_MarkSecurityAlertsSeen,
"/api/v1/plugins/{pluginId}/actions/{action}": Endpoints.post_RunPluginAction,
"/api/v1/imports/ytmusic": Endpoints.post_ImportYtmusic,
"/api/v1/rooms": Endpoints.post_CreateRoom,
"/api/v1/taste-blends": Endpoints.post_InviteTasteBlend
         },
patch: {
           "/api/v1/auth/me": Endpoints.patch_UpdateMe,
"/api/v1/users/{userId}": Endpoints.patch_UpdateUser,
"/api/v1/annotations/{targetType}/{targetId}": Endpoints.patch_ChangeAnnotation,
"/api/v1/tags/{tagId}": Endpoints.patch_UpdateTag,
"/api/v1/playlists/{playlistId}": Endpoints.patch_UpdatePlaylist,
"/api/v1/playlists/{playlistId}/items/{trackId}": Endpoints.patch_UpdatePlaylistItem,
"/api/v1/playlist-folders/{folderId}": Endpoints.patch_UpdatePlaylistFolder,
"/api/v1/views/{viewId}": Endpoints.patch_UpdateView,
"/api/v1/settings/scrobbling": Endpoints.patch_UpdateScrobblingSettings,
"/api/v1/rooms/{roomId}": Endpoints.patch_MutateRoomQueue
         },
delete: {
           "/api/v1/users/{userId}": Endpoints.delete_DeleteUser,
"/api/v1/federation/grants/{grantId}": Endpoints.delete_RevokeFederationGrant,
"/api/v1/federation/peers/{peerId}": Endpoints.delete_RemoveFederationPeer,
"/api/v1/artists/{artistId}/follow": Endpoints.delete_UnfollowArtist,
"/api/v1/tracks/{trackId}/favorite": Endpoints.delete_RemoveTrackFavorite,
"/api/v1/shares/{shareId}": Endpoints.delete_DeleteShareLink,
"/api/v1/tags/{tagId}": Endpoints.delete_DeleteTag,
"/api/v1/tags/{tagId}/aliases/{alias}": Endpoints.delete_RemoveTagAlias,
"/api/v1/playlists/{playlistId}": Endpoints.delete_DeletePlaylist,
"/api/v1/playlists/{playlistId}/items/{trackId}": Endpoints.delete_RemovePlaylistItem,
"/api/v1/playlist-folders/{folderId}": Endpoints.delete_DeletePlaylistFolder,
"/api/v1/views/{viewId}": Endpoints.delete_DeleteView,
"/api/v1/cache": Endpoints.delete_PurgeCache,
"/api/v1/lastfm/connection": Endpoints.delete_DisconnectLastfm,
"/api/v1/settings/scrobblers/{pluginId}/{scrobblerId}": Endpoints.delete_DisconnectScrobbler,
"/api/v1/settings/subsonic": Endpoints.delete_RevokeSubsonicPassword,
"/api/v1/settings/integrations/lidarr": Endpoints.delete_ClearLidarrSettings,
"/api/v1/settings/integrations/lastfm": Endpoints.delete_ClearLastfmSettings,
"/api/v1/settings/integrations/discogs": Endpoints.delete_ClearDiscogsSettings,
"/api/v1/settings/integrations/search": Endpoints.delete_ClearSearchSettings,
"/api/v1/settings/integrations/listenbrainz": Endpoints.delete_ClearListenbrainzSettings,
"/api/v1/settings/integrations/lyrics": Endpoints.delete_ClearLyricsSettings,
"/api/v1/settings/api-tokens/{tokenId}": Endpoints.delete_RevokeApiToken,
"/api/v1/rooms/{roomId}": Endpoints.delete_CloseRoom,
"/api/v1/room-invitations/{invitationId}": Endpoints.delete_RevokeRoomInvitation,
"/api/v1/taste-blends/{blendId}": Endpoints.delete_RevokeTasteBlend
         },
put: {
           "/api/v1/library/paths": Endpoints.put_UpdateLibraryPaths,
"/api/v1/artists/{artistId}/follow": Endpoints.put_FollowArtist,
"/api/v1/tracks/{trackId}/favorite": Endpoints.put_AddTrackFavorite,
"/api/v1/tags/{tagId}/parents": Endpoints.put_ReplaceTagParents,
"/api/v1/tracks/{trackId}/tags": Endpoints.put_ReplaceTrackTags,
"/api/v1/albums/{albumId}/tags": Endpoints.put_ReplaceAlbumTags,
"/api/v1/artists/{artistId}/tags": Endpoints.put_ReplaceArtistTags,
"/api/v1/playback/presence": Endpoints.put_UpdatePlaybackPresence,
"/api/v1/playback/offers/{offerId}/confirmation": Endpoints.put_ConfirmPlaybackHandoff,
"/api/v1/settings/scrobblers/{pluginId}/{scrobblerId}": Endpoints.put_ConnectScrobbler,
"/api/v1/settings/appearance": Endpoints.put_UpdateAppearanceSettings,
"/api/v1/settings/subsonic": Endpoints.put_RotateSubsonicPassword,
"/api/v1/settings/integrations/lidarr": Endpoints.put_UpdateLidarrSettings,
"/api/v1/settings/integrations/lastfm": Endpoints.put_UpdateLastfmSettings,
"/api/v1/settings/integrations/discogs": Endpoints.put_UpdateDiscogsSettings,
"/api/v1/settings/integrations/search": Endpoints.put_UpdateSearchSettings,
"/api/v1/settings/integrations/listenbrainz": Endpoints.put_UpdateListenbrainzSettings,
"/api/v1/settings/integrations/lyrics": Endpoints.put_UpdateLyricsSettings,
"/api/v1/settings/server-key": Endpoints.put_UpdateServerKey,
"/api/v1/room-invitations/{invitationId}/acceptance": Endpoints.put_AcceptRoomInvitation,
"/api/v1/taste-blends/{blendId}/acceptance": Endpoints.put_AcceptTasteBlend
         },
head: {
           "/api/v1/videos/{videoId}/stream": Endpoints.head_HeadVideo,
"/api/v1/stream/{trackId}": Endpoints.head_HeadTrack
         }
     }
     
     // </EndpointByMethod>
     

    // <EndpointByMethod.Shorthands>
    export type GetEndpoints = EndpointByMethod["get"]
export type PostEndpoints = EndpointByMethod["post"]
export type PatchEndpoints = EndpointByMethod["patch"]
export type DeleteEndpoints = EndpointByMethod["delete"]
export type PutEndpoints = EndpointByMethod["put"]
export type HeadEndpoints = EndpointByMethod["head"]
    // </EndpointByMethod.Shorthands>
    