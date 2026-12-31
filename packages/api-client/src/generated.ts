// @ts-nocheck
import type * as __TypedOpenapi from "./generated.types.js";

  import { Effect, Schema, Struct } from "effect";

// <DefaultSchemas>
const Boolean_default_false_prop = Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false)));
const Int_default_200_prop = Schema.Int.pipe(Schema.withDecodingDefaultType(Effect.succeed(200)));
const Int_default_0_prop = Schema.Int.pipe(Schema.withDecodingDefaultType(Effect.succeed(0)));

// </DefaultSchemas>

// <Schemas>
export type RegisterPlaybackPlayerRequest = __TypedOpenapi.Schemas.RegisterPlaybackPlayerRequest;
export const RegisterPlaybackPlayerRequest = Schema.Struct({ name: Schema.String });

export type Uuid = __TypedOpenapi.Schemas.Uuid;
export const Uuid = Schema.String;

export type PlaybackPlayerRegistration = __TypedOpenapi.Schemas.PlaybackPlayerRegistration;
export const PlaybackPlayerRegistration = Schema.Struct({ playerId: Uuid, proof: Schema.String });

export type OnlinePlaybackPlayer = __TypedOpenapi.Schemas.OnlinePlaybackPlayer;
export const OnlinePlaybackPlayer = Schema.Struct({ playerId: Uuid, name: Schema.String, trackTitle: Schema.NullOr(Schema.String), playing: Schema.Boolean });

export type PlaybackPlayerList = __TypedOpenapi.Schemas.PlaybackPlayerList;
export const PlaybackPlayerList = Schema.Struct({ items: Schema.Array(OnlinePlaybackPlayer) });

export type PlaybackPresenceRequest = __TypedOpenapi.Schemas.PlaybackPresenceRequest;
export const PlaybackPresenceRequest = Schema.Struct({ trackId: Schema.NullOr(Uuid), playing: Schema.Boolean });

export type StartPlaybackTransferRequest = __TypedOpenapi.Schemas.StartPlaybackTransferRequest;
export const StartPlaybackTransferRequest = Schema.Struct({ sourcePlayerId: Uuid, destinationPlayerId: Uuid });

export type PlaybackControlVersion = __TypedOpenapi.Schemas.PlaybackControlVersion;
export const PlaybackControlVersion = Schema.Int;

export type PlaybackSnapshot = __TypedOpenapi.Schemas.PlaybackSnapshot;
export const PlaybackSnapshot = Schema.Struct({ trackIds: Schema.Array(Uuid), currentIndex: Schema.Int, positionMs: Schema.Int, wasPlaying: Schema.Boolean });

export type RequestPlaybackHandoffRequest = __TypedOpenapi.Schemas.RequestPlaybackHandoffRequest;
export const RequestPlaybackHandoffRequest = Schema.Struct({ controlVersion: PlaybackControlVersion });

export type ConfirmPlaybackHandoffRequest = __TypedOpenapi.Schemas.ConfirmPlaybackHandoffRequest;
export const ConfirmPlaybackHandoffRequest = Schema.Struct({ requestId: Uuid, controlVersion: PlaybackControlVersion, snapshot: PlaybackSnapshot });

export type Timestamp = __TypedOpenapi.Schemas.Timestamp;
export const Timestamp = Schema.String;

export type PlaybackOffered = __TypedOpenapi.Schemas.PlaybackOffered;
export const PlaybackOffered = Schema.Struct({ state: Schema.Literal("offered"), offerId: Uuid, sourcePlayerId: Uuid, sourceName: Schema.String, controlVersion: PlaybackControlVersion, expiresAt: Timestamp });

export type PlaybackOfferList = __TypedOpenapi.Schemas.PlaybackOfferList;
export const PlaybackOfferList = Schema.Struct({ items: Schema.Array(PlaybackOffered), total: Schema.Int, limit: Schema.Int, offset: Schema.Int });

export type PlaybackPending = __TypedOpenapi.Schemas.PlaybackPending;
export const PlaybackPending = Schema.Struct({ state: Schema.Literal("pending"), offerId: Uuid, sourcePlayerId: Uuid, destinationPlayerId: Uuid, destinationName: Schema.String, requestId: Uuid, controlVersion: PlaybackControlVersion, expiresAt: Timestamp });

export type PlaybackGranted = __TypedOpenapi.Schemas.PlaybackGranted;
export const PlaybackGranted = Schema.Struct({ state: Schema.Literal("granted"), offerId: Uuid, sourcePlayerId: Uuid, destinationPlayerId: Uuid, destinationName: Schema.String, requestId: Uuid, controlVersion: PlaybackControlVersion, snapshot: PlaybackSnapshot });

export type PlaybackExpired = __TypedOpenapi.Schemas.PlaybackExpired;
export const PlaybackExpired = Schema.Struct({ state: Schema.Literal("expired"), offerId: Uuid, controlVersion: PlaybackControlVersion, expiresAt: Timestamp });

export type PlaybackTransfer = __TypedOpenapi.Schemas.PlaybackTransfer;
export const PlaybackTransfer = Schema.Union([PlaybackOffered, PlaybackPending, PlaybackGranted]).check(Schema.makeFilter((data) => [Schema.is(PlaybackOffered)(data), Schema.is(PlaybackPending)(data), Schema.is(PlaybackGranted)(data)].filter(Boolean).length === 1));

export type RequestedPlaybackHandoff = __TypedOpenapi.Schemas.RequestedPlaybackHandoff;
export const RequestedPlaybackHandoff = Schema.Union([PlaybackPending, PlaybackGranted, PlaybackExpired]).check(Schema.makeFilter((data) => [Schema.is(PlaybackPending)(data), Schema.is(PlaybackGranted)(data), Schema.is(PlaybackExpired)(data)].filter(Boolean).length === 1));

export type PlaybackHandoff = __TypedOpenapi.Schemas.PlaybackHandoff;
export const PlaybackHandoff = Schema.Union([PlaybackOffered, PlaybackPending, PlaybackGranted, PlaybackExpired]).check(Schema.makeFilter((data) => [Schema.is(PlaybackOffered)(data), Schema.is(PlaybackPending)(data), Schema.is(PlaybackGranted)(data), Schema.is(PlaybackExpired)(data)].filter(Boolean).length === 1));

export type PlaybackRemoteAction = __TypedOpenapi.Schemas.PlaybackRemoteAction;
export const PlaybackRemoteAction = Schema.Literals(["play", "pause", "next", "previous", "seek"]);

export type PlaybackRemoteCommandRequest = __TypedOpenapi.Schemas.PlaybackRemoteCommandRequest;
export const PlaybackRemoteCommandRequest = Schema.Struct({ action: PlaybackRemoteAction, positionMs: Schema.optional(Schema.NullOr(Schema.Int)) });

export type PlaybackRemoteCommandAck = __TypedOpenapi.Schemas.PlaybackRemoteCommandAck;
export const PlaybackRemoteCommandAck = Schema.Struct({ accepted: Schema.Literal(true), offerId: Uuid, action: PlaybackRemoteAction });

export type SocialRecipient = __TypedOpenapi.Schemas.SocialRecipient;
export const SocialRecipient = Schema.Struct({ recipientUsername: Schema.String });

export type SocialPeer = __TypedOpenapi.Schemas.SocialPeer;
export const SocialPeer = Schema.Struct({ id: Uuid, displayName: Schema.String });

export type SocialInvitation = __TypedOpenapi.Schemas.SocialInvitation;
export const SocialInvitation = Schema.Struct({ inviter: SocialPeer, expiresAt: Timestamp });

export type MyHostedRoom = __TypedOpenapi.Schemas.MyHostedRoom;
export const MyHostedRoom = Schema.Struct({ kind: Schema.Literal("hosted"), roomId: Uuid, invitationId: Schema.NullOr(Uuid) });

export type MyPendingRoomInvitation = __TypedOpenapi.Schemas.MyPendingRoomInvitation;
export const MyPendingRoomInvitation = Schema.Struct({ kind: Schema.Literal("pending_invitation"), invitationId: Uuid, inviter: SocialPeer, expiresAt: Timestamp });

export type MyGuestRoom = __TypedOpenapi.Schemas.MyGuestRoom;
export const MyGuestRoom = Schema.Struct({ kind: Schema.Literal("guest"), roomId: Uuid, invitationId: Uuid });

export type MyRooms = __TypedOpenapi.Schemas.MyRooms;
export const MyRooms = Schema.Struct({ items: Schema.Array(Schema.Union([MyHostedRoom, MyPendingRoomInvitation, MyGuestRoom]).check(Schema.makeFilter((data) => [Schema.is(MyHostedRoom)(data), Schema.is(MyPendingRoomInvitation)(data), Schema.is(MyGuestRoom)(data)].filter(Boolean).length === 1))), total: Schema.Int, limit: Schema.Int, offset: Schema.Int });

export type RoomCreated = __TypedOpenapi.Schemas.RoomCreated;
export const RoomCreated = Schema.Struct({ roomId: Uuid, invitationId: Uuid, expiresAt: Timestamp });

export type RoomJoined = __TypedOpenapi.Schemas.RoomJoined;
export const RoomJoined = Schema.Struct({ roomId: Uuid });

export type RoomQueueVersion = __TypedOpenapi.Schemas.RoomQueueVersion;
export const RoomQueueVersion = Schema.Int;

export type RoomQueueEntry = __TypedOpenapi.Schemas.RoomQueueEntry;
export const RoomQueueEntry = Schema.Struct({ entryId: Uuid, trackId: Uuid });

export type Room = __TypedOpenapi.Schemas.Room;
export const Room = Schema.Struct({ roomId: Uuid, host: SocialPeer, guest: Schema.NullOr(SocialPeer), queueVersion: RoomQueueVersion, queue: Schema.Array(RoomQueueEntry) });

export type RoomQueueAppend = __TypedOpenapi.Schemas.RoomQueueAppend;
export const RoomQueueAppend = Schema.Struct({ kind: Schema.Literal("append"), trackId: Uuid });

export type RoomQueueMove = __TypedOpenapi.Schemas.RoomQueueMove;
export const RoomQueueMove = Schema.Struct({ kind: Schema.Literal("move"), entryId: Uuid, beforeEntryId: Schema.NullOr(Uuid) });

export type RoomQueueRemove = __TypedOpenapi.Schemas.RoomQueueRemove;
export const RoomQueueRemove = Schema.Struct({ kind: Schema.Literal("remove"), entryId: Uuid });

export type RoomQueueClaim = __TypedOpenapi.Schemas.RoomQueueClaim;
export const RoomQueueClaim = Schema.Struct({ kind: Schema.Literal("claim"), entryId: Uuid });

export type RoomQueueMutation = __TypedOpenapi.Schemas.RoomQueueMutation;
export const RoomQueueMutation = Schema.Struct({ expectedVersion: RoomQueueVersion, edit: Schema.Union([RoomQueueAppend, RoomQueueMove, RoomQueueRemove, RoomQueueClaim]).check(Schema.makeFilter((data) => [Schema.is(RoomQueueAppend)(data), Schema.is(RoomQueueMove)(data), Schema.is(RoomQueueRemove)(data), Schema.is(RoomQueueClaim)(data)].filter(Boolean).length === 1)) });

export type MySentTasteBlendInvitation = __TypedOpenapi.Schemas.MySentTasteBlendInvitation;
export const MySentTasteBlendInvitation = Schema.Struct({ kind: Schema.Literal("pending_sent"), blendId: Uuid, expiresAt: Timestamp });

export type MyReceivedTasteBlendInvitation = __TypedOpenapi.Schemas.MyReceivedTasteBlendInvitation;
export const MyReceivedTasteBlendInvitation = Schema.Struct({ kind: Schema.Literal("pending_received"), blendId: Uuid, inviter: SocialPeer, expiresAt: Timestamp });

export type MyActiveTasteBlend = __TypedOpenapi.Schemas.MyActiveTasteBlend;
export const MyActiveTasteBlend = Schema.Struct({ kind: Schema.Literal("active"), blendId: Uuid, peer: SocialPeer });

export type MyTasteBlends = __TypedOpenapi.Schemas.MyTasteBlends;
export const MyTasteBlends = Schema.Struct({ items: Schema.Array(Schema.Union([MySentTasteBlendInvitation, MyReceivedTasteBlendInvitation, MyActiveTasteBlend]).check(Schema.makeFilter((data) => [Schema.is(MySentTasteBlendInvitation)(data), Schema.is(MyReceivedTasteBlendInvitation)(data), Schema.is(MyActiveTasteBlend)(data)].filter(Boolean).length === 1))), total: Schema.Int, limit: Schema.Int, offset: Schema.Int });

export type TasteBlendCreated = __TypedOpenapi.Schemas.TasteBlendCreated;
export const TasteBlendCreated = Schema.Struct({ blendId: Uuid, expiresAt: Timestamp });

export type TasteBlendReady = __TypedOpenapi.Schemas.TasteBlendReady;
export const TasteBlendReady = Schema.Struct({ state: Schema.Literal("ready"), basis: Schema.Literal("favorites"), scorePercent: Schema.Int, trackIds: Schema.Array(Uuid) });

export type TasteBlendInsufficientSignal = __TypedOpenapi.Schemas.TasteBlendInsufficientSignal;
export const TasteBlendInsufficientSignal = Schema.Struct({ state: Schema.Literal("insufficient_signal"), basis: Schema.Literal("favorites") });

export type TasteBlendResult = __TypedOpenapi.Schemas.TasteBlendResult;
export const TasteBlendResult = Schema.Union([TasteBlendReady, TasteBlendInsufficientSignal]).check(Schema.makeFilter((data) => [Schema.is(TasteBlendReady)(data), Schema.is(TasteBlendInsufficientSignal)(data)].filter(Boolean).length === 1));

export type PartialReleaseDate = __TypedOpenapi.Schemas.PartialReleaseDate;
export const PartialReleaseDate = Schema.String;

export type ReleaseDate = __TypedOpenapi.Schemas.ReleaseDate;
export const ReleaseDate = Schema.String;

export type TagValue = __TypedOpenapi.Schemas.TagValue;
export const TagValue = Schema.Union([Schema.String, Schema.Number, Schema.Null]);

export type UserRole = __TypedOpenapi.Schemas.UserRole;
export const UserRole = Schema.Literals(["owner", "member"]);

export type FacetName = __TypedOpenapi.Schemas.FacetName;
export const FacetName = Schema.Literals(["genre", "mood", "contexte", "energie", "langue", "epoque", "version", "bpm", "custom"]);

export type VersionFacet = __TypedOpenapi.Schemas.VersionFacet;
export const VersionFacet = Schema.Literals(["original", "remix", "live", "edit", "sped-up", "slowed", "instrumental", "acapella", "extended"]);

export type SpecialFilter = __TypedOpenapi.Schemas.SpecialFilter;
export const SpecialFilter = Schema.Literals(["untagged", "explicit", "favorite", "missing"]);

export type TagValueType = __TypedOpenapi.Schemas.TagValueType;
export const TagValueType = Schema.Literals(["enum", "number", "date", "text"]);

export type TagSource = __TypedOpenapi.Schemas.TagSource;
export const TagSource = Schema.Literals(["manual", "auto", "import"]);

export type TargetType = __TypedOpenapi.Schemas.TargetType;
export const TargetType = Schema.Literals(["track", "album", "artist"]);

export type PlaylistMode = __TypedOpenapi.Schemas.PlaylistMode;
export const PlaylistMode = Schema.Literals(["manual", "auto", "hybrid"]);

export type PlaylistItemOrigin = __TypedOpenapi.Schemas.PlaylistItemOrigin;
export const PlaylistItemOrigin = Schema.Literals(["manual", "pin", "exclusion"]);

export type JobKind = __TypedOpenapi.Schemas.JobKind;
export const JobKind = Schema.Literals(["scan", "acquire", "import", "transcode", "backfill"]);

export type JobState = __TypedOpenapi.Schemas.JobState;
export const JobState = Schema.Literals(["queued", "running", "succeeded", "failed", "canceled"]);

export type AcquisitionProvider = __TypedOpenapi.Schemas.AcquisitionProvider;
export const AcquisitionProvider = Schema.Literals(["qobuz", "deezer", "youtube", "local", "lidarr"]);

export type AcquisitionStatus = __TypedOpenapi.Schemas.AcquisitionStatus;
export const AcquisitionStatus = Schema.Literals(["queued", "resolving", "downloading", "importing", "done", "failed", "canceled"]);

export type AcquisitionErrorCode = __TypedOpenapi.Schemas.AcquisitionErrorCode;
export const AcquisitionErrorCode = Schema.Literals(["provider_unavailable", "not_found", "quality_rejected", "duplicate", "import_failed", "canceled"]);

export type ReleaseType = __TypedOpenapi.Schemas.ReleaseType;
export const ReleaseType = Schema.Literals(["album", "single", "ep", "compilation", "soundtrack", "live"]);

export type TrackFormat = __TypedOpenapi.Schemas.TrackFormat;
export const TrackFormat = Schema.Literals(["flac", "m4a", "mp3", "opus", "ogg", "wav"]);

export type VideoFormat = __TypedOpenapi.Schemas.VideoFormat;
export const VideoFormat = Schema.Literals(["mp4", "webm", "mkv", "mov", "m4v"]);

export type PlaySource = __TypedOpenapi.Schemas.PlaySource;
export const PlaySource = Schema.Literals(["web", "pwa", "api"]);

export type CoverKind = __TypedOpenapi.Schemas.CoverKind;
export const CoverKind = Schema.Literals(["album", "artist", "playlist"]);

export type HealthStatus = __TypedOpenapi.Schemas.HealthStatus;
export const HealthStatus = Schema.Literals(["ok", "degraded"]);

export type ComponentStatus = __TypedOpenapi.Schemas.ComponentStatus;
export const ComponentStatus = Schema.Literals(["ok", "degraded", "unavailable"]);

export type ImportSource = __TypedOpenapi.Schemas.ImportSource;
export const ImportSource = Schema.Literal("ytmusic");

export type ContractVersion = __TypedOpenapi.Schemas.ContractVersion;
export const ContractVersion = Schema.Literal("v1");

export type ErrorDetail = __TypedOpenapi.Schemas.ErrorDetail;
export const ErrorDetail = Schema.Struct({ field: Schema.optional(Schema.String), code: Schema.String, detail: Schema.String });

export type Errors = __TypedOpenapi.Schemas.Errors;
export const Errors = Schema.Array(ErrorDetail);

export type Problem = __TypedOpenapi.Schemas.Problem;
export const Problem = Schema.Struct({ type: Schema.String, title: Schema.String, status: Schema.Int, detail: Schema.String, instance: Schema.String, code: Schema.String, errors: Schema.optional(Errors), position: Schema.optional(Schema.Int) });

export type ScrobblingStatus = __TypedOpenapi.Schemas.ScrobblingStatus;
export const ScrobblingStatus = Schema.Struct({ enabled: Schema.optional(Schema.Boolean), lastfmConnected: Schema.Boolean, lastfmUsername: Schema.optional(Schema.NullOr(Schema.String)), listenbrainzConnected: Schema.Boolean, listenbrainzUsername: Schema.optional(Schema.NullOr(Schema.String)), pendingScrobbles: Schema.optional(Schema.Int), lastDeliveredAt: Schema.optional(Schema.NullOr(Timestamp)), lastError: Schema.optional(Schema.NullOr(Schema.String)) });

export type User = __TypedOpenapi.Schemas.User;
export const User = Schema.Struct({ id: Uuid, username: Schema.String, displayName: Schema.String, role: UserRole, createdAt: Timestamp, lastSeenAt: Schema.optional(Schema.NullOr(Timestamp)), scrobbling: ScrobblingStatus });

export type AppearanceTheme = __TypedOpenapi.Schemas.AppearanceTheme;
export const AppearanceTheme = Schema.NullOr(Schema.String);

export type AppearanceLocale = __TypedOpenapi.Schemas.AppearanceLocale;
export const AppearanceLocale = Schema.NullOr(Schema.Literals(["fr", "en"]));

export type AppearanceSettings = __TypedOpenapi.Schemas.AppearanceSettings;
export const AppearanceSettings = Schema.Struct({ theme: AppearanceTheme, locale: AppearanceLocale });

export type AppearanceUpdate = __TypedOpenapi.Schemas.AppearanceUpdate;
export const AppearanceUpdate = Schema.Struct({ theme: Schema.optional(AppearanceTheme), locale: Schema.optional(AppearanceLocale) });

export type ScrobbleRetryResult = __TypedOpenapi.Schemas.ScrobbleRetryResult;
export const ScrobbleRetryResult = Schema.Struct({ delivered: Schema.Int, failed: Schema.Int });

export type Scrobbler = __TypedOpenapi.Schemas.Scrobbler;
export const Scrobbler = Schema.Struct({ pluginId: Schema.String, scrobblerId: Schema.String, name: Schema.String, description: Schema.String, fields: Schema.Array(Schema.Literals(["username", "password", "token"])), selfHosted: Schema.Boolean, address: Schema.NullOr(Schema.String), available: Schema.Boolean, connected: Schema.Boolean, username: Schema.NullOr(Schema.String), pendingScrobbles: Schema.Int, lastError: Schema.optional(Schema.NullOr(Schema.String)) });

export type ScrobblerList = __TypedOpenapi.Schemas.ScrobblerList;
export const ScrobblerList = Schema.Struct({ items: Schema.Array(Scrobbler) });

export type ScrobblerConnect = __TypedOpenapi.Schemas.ScrobblerConnect;
export const ScrobblerConnect = Schema.Struct({ address: Schema.optional(Schema.String), username: Schema.optional(Schema.String), password: Schema.optional(Schema.String), token: Schema.optional(Schema.String) });

export type ArtistRef = __TypedOpenapi.Schemas.ArtistRef;
export const ArtistRef = Schema.Struct({ id: Uuid, name: Schema.String, role: Schema.optional(Schema.NullOr(Schema.String)) });

export type Artist = __TypedOpenapi.Schemas.Artist;
export const Artist = Schema.Struct({ id: Uuid, name: Schema.String, sortName: Schema.String, mbid: Schema.NullOr(Schema.String), imageId: Schema.NullOr(Uuid), trackCount: Schema.Int, albumCount: Schema.Int, addedAt: Timestamp });

export type ArtistStats = __TypedOpenapi.Schemas.ArtistStats;
export const ArtistStats = Schema.Struct({ albumCount: Schema.Int, trackCount: Schema.Int, durationMs: Schema.Int, playCount: Schema.Int, lastPlayedAt: Schema.NullOr(Timestamp) });

export type Album = __TypedOpenapi.Schemas.Album;
export const Album = Schema.Struct({ id: Uuid, title: Schema.String, sortTitle: Schema.String, year: Schema.NullOr(Schema.Int), releaseDate: Schema.NullOr(ReleaseDate), releaseType: ReleaseType, mbid: Schema.NullOr(Schema.String), coverId: Schema.NullOr(Uuid), trackCount: Schema.Int, durationMs: Schema.Int, addedAt: Timestamp, artists: Schema.Array(ArtistRef) });

export type ArtistDiscography = __TypedOpenapi.Schemas.ArtistDiscography;
export const ArtistDiscography = Schema.Struct({ albums: Schema.Array(Album), singlesAndEps: Schema.Array(Album), compilations: Schema.Array(Album), appearsOn: Schema.Array(Album) });

export type RelatedArtist = __TypedOpenapi.Schemas.RelatedArtist;
export const RelatedArtist = Schema.Struct({ id: Uuid, name: Schema.String, imageId: Schema.NullOr(Uuid), sharedTagCount: Schema.Int, coListenDays: Schema.Int });

export type Tag = __TypedOpenapi.Schemas.Tag;
export const Tag = Schema.Struct({ id: Uuid, facet: FacetName, slug: Schema.String, name: Schema.String, color: Schema.NullOr(Schema.String), hidden: Schema.Boolean, valueType: TagValueType, parents: Schema.Array(Uuid), aliases: Schema.Array(Schema.String), createdAt: Timestamp });

export type AssertionVia = __TypedOpenapi.Schemas.AssertionVia;
export const AssertionVia = Schema.Struct({ type: TargetType, id: Uuid });

export type AssertionView = __TypedOpenapi.Schemas.AssertionView;
export const AssertionView = Schema.Struct({ tag: Tag, value: TagValue, source: TagSource, inherited: Schema.Boolean, via: Schema.NullOr(AssertionVia) });

export type Track = __TypedOpenapi.Schemas.Track;
export const Track = Schema.Struct({ id: Uuid, title: Schema.String, albumId: Uuid, albumTitle: Schema.String, coverId: Schema.NullOr(Schema.String), artists: Schema.Array(ArtistRef), trackNo: Schema.NullOr(Schema.Int), discNo: Schema.NullOr(Schema.Int), durationMs: Schema.Int, addedAt: Timestamp, releaseDate: Schema.NullOr(ReleaseDate), isrc: Schema.NullOr(Schema.String), mbid: Schema.NullOr(Schema.String), path: Schema.String, format: TrackFormat, bitRate: Schema.NullOr(Schema.Int), sampleRate: Schema.NullOr(Schema.Int), channels: Schema.NullOr(Schema.Int), loudnessLufs: Schema.optional(Schema.NullOr(Schema.Number)), loudnessPeakDb: Schema.optional(Schema.NullOr(Schema.Number)), sizeBytes: Schema.Int, explicit: Schema.Boolean, favorite: Schema.Boolean, playCount: Schema.Int, lastPlayedAt: Schema.NullOr(Timestamp), tags: Schema.Array(AssertionView), version: Schema.optional(Schema.NullOr(VersionFacet)) });

export type ArtistOverview = __TypedOpenapi.Schemas.ArtistOverview;
export const ArtistOverview = Schema.Struct({ artist: Artist, followed: Schema.Boolean, stats: ArtistStats, topTracks: Schema.Array(Track), discography: ArtistDiscography, relatedArtists: Schema.Array(RelatedArtist) });

export type LidarrFollowSync = __TypedOpenapi.Schemas.LidarrFollowSync;
export const LidarrFollowSync = Schema.Literals(["tracked", "not_configured", "not_found", "unavailable", "owner_required", "ambiguous"]);

export type AnnotationTargetType_schemas = __TypedOpenapi.Schemas.AnnotationTargetType_schemas;
export const AnnotationTargetType_schemas = Schema.Literals(["track", "album", "artist"]);

export type Rating = __TypedOpenapi.Schemas.Rating;
export const Rating = Schema.NullOr(Schema.Int);

export type Annotation = __TypedOpenapi.Schemas.Annotation;
export const Annotation = Schema.Struct({ targetType: AnnotationTargetType_schemas, targetId: Uuid, favorite: Schema.Boolean, rating: Rating });

export type AnnotationChange = __TypedOpenapi.Schemas.AnnotationChange;
export const AnnotationChange = Schema.Struct({ favorite: Schema.optional(Schema.Boolean), rating: Schema.optional(Rating) });

export type ArtistFollow = __TypedOpenapi.Schemas.ArtistFollow;
export const ArtistFollow = Schema.Struct({ artistId: Uuid, followedAt: Timestamp, lidarr: LidarrFollowSync });

export type ArtistFollowItem = __TypedOpenapi.Schemas.ArtistFollowItem;
export const ArtistFollowItem = Schema.Struct({ artist: Artist, followedAt: Timestamp });

export type ArtistFollowList = __TypedOpenapi.Schemas.ArtistFollowList;
export const ArtistFollowList = Schema.Struct({ items: Schema.Array(ArtistFollowItem), total: Schema.Int, limit: Schema.Int, offset: Schema.Int });

export type FollowedRelease = __TypedOpenapi.Schemas.FollowedRelease;
export const FollowedRelease = Schema.Struct({ provider: Schema.Literals(["lidarr", "musicbrainz"]), providerId: Schema.String, title: Schema.String, releaseType: Schema.String, releaseDate: Schema.NullOr(PartialReleaseDate), upcoming: Schema.Boolean, artist: ArtistRef, owned: Schema.Boolean, albumId: Schema.NullOr(Uuid), requestable: Schema.Boolean, url: Schema.String });

export type FollowedArtistStatus = __TypedOpenapi.Schemas.FollowedArtistStatus;
export const FollowedArtistStatus = Schema.Struct({ artistId: Uuid, name: Schema.String, state: Schema.Literals(["tracked", "pending", "ambiguous", "not_found"]) });

export type FollowedReleases = __TypedOpenapi.Schemas.FollowedReleases;
export const FollowedReleases = Schema.Struct({ from: ReleaseDate, to: ReleaseDate, items: Schema.Array(FollowedRelease), artists: Schema.Array(FollowedArtistStatus) });

export type AlbumDetail = __TypedOpenapi.Schemas.AlbumDetail;
export const AlbumDetail = Album.mapFields(Struct.assign((Schema.Struct({ tracks: Schema.Array(Track) })).fields));

export type WeeklyMixTrack = __TypedOpenapi.Schemas.WeeklyMixTrack;
export const WeeklyMixTrack = Schema.Struct({ id: Uuid, title: Schema.String, artistNames: Schema.Array(Schema.String), coverId: Schema.NullOr(Schema.String), durationMs: Schema.Int });

export type WeeklyMixReady = __TypedOpenapi.Schemas.WeeklyMixReady;
export const WeeklyMixReady = Schema.Struct({ state: Schema.Literal("ready"), weekStart: Timestamp, items: Schema.Array(WeeklyMixTrack) });

export type WeeklyMixEmpty = __TypedOpenapi.Schemas.WeeklyMixEmpty;
export const WeeklyMixEmpty = Schema.Struct({ state: Schema.Literal("empty"), weekStart: Timestamp, reason: Schema.Literals(["insufficient_signal", "no_candidate"]) });

export type WeeklyMix = __TypedOpenapi.Schemas.WeeklyMix;
export const WeeklyMix = Schema.Union([WeeklyMixReady, WeeklyMixEmpty]).check(Schema.makeFilter((data) => [Schema.is(WeeklyMixReady)(data), Schema.is(WeeklyMixEmpty)(data)].filter(Boolean).length === 1));

export type RecommendationSource = __TypedOpenapi.Schemas.RecommendationSource;
export const RecommendationSource = Schema.Literals(["collaborative_filtering", "similar_recording"]);

export type RecommendationSeed = __TypedOpenapi.Schemas.RecommendationSeed;
export const RecommendationSeed = Schema.Struct({ trackId: Uuid, title: Schema.String });

export type RecommendationItem = __TypedOpenapi.Schemas.RecommendationItem;
export const RecommendationItem = Schema.Struct({ id: Uuid, title: Schema.String, artistNames: Schema.Array(Schema.String), coverId: Schema.NullOr(Schema.String), durationMs: Schema.Int, basis: RecommendationSource, seed: Schema.NullOr(RecommendationSeed) });

export type RecommendationsReady = __TypedOpenapi.Schemas.RecommendationsReady;
export const RecommendationsReady = Schema.Struct({ state: Schema.Literal("ready"), sources: Schema.Array(RecommendationSource), items: Schema.Array(RecommendationItem) });

export type RecommendationsEmpty = __TypedOpenapi.Schemas.RecommendationsEmpty;
export const RecommendationsEmpty = Schema.Struct({ state: Schema.Literal("empty"), reason: Schema.Literals(["no_signal", "no_local_match", "disabled"]) });

export type Recommendations = __TypedOpenapi.Schemas.Recommendations;
export const Recommendations = Schema.Union([RecommendationsReady, RecommendationsEmpty]).check(Schema.makeFilter((data) => [Schema.is(RecommendationsReady)(data), Schema.is(RecommendationsEmpty)(data)].filter(Boolean).length === 1));

export type Video = __TypedOpenapi.Schemas.Video;
export const Video = Schema.Struct({ id: Uuid, title: Schema.String, durationMs: Schema.Int, width: Schema.Int, height: Schema.Int, format: VideoFormat, sizeBytes: Schema.Int, addedAt: Timestamp, path: Schema.String });

export type LyricLine = __TypedOpenapi.Schemas.LyricLine;
export const LyricLine = Schema.Struct({ timeMs: Schema.NullOr(Schema.Int), text: Schema.String });

export type TrackLyrics = __TypedOpenapi.Schemas.TrackLyrics;
export const TrackLyrics = Schema.Struct({ trackId: Uuid, source: Schema.Literals(["local", "lrclib", "none"]), synced: Schema.Boolean, lines: Schema.Array(LyricLine), plain: Schema.NullOr(Schema.String), attribution: Schema.NullOr(Schema.String) });

export type ShareTargetType = __TypedOpenapi.Schemas.ShareTargetType;
export const ShareTargetType = Schema.Literals(["track", "album", "playlist"]);

export type CreateShareLinkRequest = __TypedOpenapi.Schemas.CreateShareLinkRequest;
export const CreateShareLinkRequest = Schema.Struct({ targetType: ShareTargetType, targetId: Uuid, expiresInDays: Schema.optional(Schema.NullOr(Schema.Int)) });

export type ShareLink = __TypedOpenapi.Schemas.ShareLink;
export const ShareLink = Schema.Struct({ id: Uuid, token: Schema.String, targetType: ShareTargetType, targetId: Uuid, path: Schema.String, createdAt: Timestamp, expiresAt: Schema.NullOr(Timestamp) });

export type ShareLinkList = __TypedOpenapi.Schemas.ShareLinkList;
export const ShareLinkList = Schema.Struct({ items: Schema.Array(ShareLink) });

export type PublicShareTrack = __TypedOpenapi.Schemas.PublicShareTrack;
export const PublicShareTrack = Schema.Struct({ title: Schema.String, artists: Schema.String, durationMs: Schema.Int });

export type PublicShare = __TypedOpenapi.Schemas.PublicShare;
export const PublicShare = Schema.Struct({ token: Schema.String, targetType: ShareTargetType, title: Schema.String, subtitle: Schema.String, description: Schema.String, tracks: Schema.Array(PublicShareTrack), createdAt: Timestamp, expiresAt: Schema.NullOr(Timestamp) });

export type TagGraphNode = __TypedOpenapi.Schemas.TagGraphNode;
export const TagGraphNode = Schema.Struct({ id: Uuid, facet: FacetName, slug: Schema.String, name: Schema.String, color: Schema.NullOr(Schema.String), hidden: Schema.Boolean, trackCount: Schema.Int });

export type TagParentEdge = __TypedOpenapi.Schemas.TagParentEdge;
export const TagParentEdge = Schema.Struct({ childId: Uuid, parentId: Uuid });

export type TagCooccurrenceEdge = __TypedOpenapi.Schemas.TagCooccurrenceEdge;
export const TagCooccurrenceEdge = Schema.Struct({ sourceId: Uuid, targetId: Uuid, weight: Schema.Int });

export type TagGraph = __TypedOpenapi.Schemas.TagGraph;
export const TagGraph = Schema.Struct({ nodes: Schema.Array(TagGraphNode), parentEdges: Schema.Array(TagParentEdge), cooccurrenceEdges: Schema.Array(TagCooccurrenceEdge) });

export type FacetValue = __TypedOpenapi.Schemas.FacetValue;
export const FacetValue = Schema.Struct({ value: Schema.String, count: Schema.Int, tagId: Schema.optional(Schema.NullOr(Uuid)) });

export type Facet = __TypedOpenapi.Schemas.Facet;
export const Facet = Schema.Struct({ name: FacetName, valueType: TagValueType, multiValued: Schema.Boolean, tagCount: Schema.Int, values: Schema.optional(Schema.Array(FacetValue)) });

export type AssertionInput = __TypedOpenapi.Schemas.AssertionInput;
export const AssertionInput = Schema.Struct({ tagId: Uuid, value: Schema.optional(TagValue) });

export type Playlist = __TypedOpenapi.Schemas.Playlist;
export const Playlist = Schema.Struct({ id: Uuid, ownerId: Uuid, name: Schema.String, description: Schema.NullOr(Schema.String), mode: PlaylistMode, rule: Schema.NullOr(Schema.String), frozen: Schema.Boolean, coverId: Schema.NullOr(Uuid), itemCount: Schema.Int, durationMs: Schema.Int, createdAt: Timestamp, updatedAt: Timestamp, sortHint: Schema.String, folderId: Schema.optional(Schema.NullOr(Uuid)) });

export type PlaylistFolder = __TypedOpenapi.Schemas.PlaylistFolder;
export const PlaylistFolder = Schema.Struct({ id: Uuid, ownerId: Uuid, name: Schema.String, position: Schema.Number, playlistCount: Schema.Int, createdAt: Timestamp, updatedAt: Timestamp });

export type PlaylistItem = __TypedOpenapi.Schemas.PlaylistItem;
export const PlaylistItem = Schema.Struct({ trackId: Uuid, position: Schema.Number, origin: PlaylistItemOrigin, addedAt: Timestamp, addedBy: Schema.NullOr(Uuid) });

export type PlaylistItemDetail = __TypedOpenapi.Schemas.PlaylistItemDetail;
export const PlaylistItemDetail = PlaylistItem.mapFields(Struct.assign((Schema.Struct({ track: Track })).fields));

export type PlaylistItemInput = __TypedOpenapi.Schemas.PlaylistItemInput;
export const PlaylistItemInput = Schema.Struct({ trackId: Uuid, position: Schema.optional(Schema.Number), origin: Schema.optional(PlaylistItemOrigin) });

export type PlaylistResolveResult = __TypedOpenapi.Schemas.PlaylistResolveResult;
export const PlaylistResolveResult = Schema.Struct({ playlistId: Uuid, mode: PlaylistMode, items: Schema.Array(PlaylistItemDetail), itemCount: Schema.Int, durationMs: Schema.Int });

export type SavedView = __TypedOpenapi.Schemas.SavedView;
export const SavedView = Schema.Struct({ id: Uuid, ownerId: Uuid, name: Schema.String, query: Schema.String, sort: Schema.NullOr(Schema.String), createdAt: Timestamp, updatedAt: Timestamp });

export type Job = __TypedOpenapi.Schemas.Job;
export const Job = Schema.Struct({ id: Uuid, kind: JobKind, state: JobState, progress: Schema.Number, message: Schema.NullOr(Schema.String), payload: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)), result: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)), createdAt: Timestamp, startedAt: Schema.NullOr(Timestamp), finishedAt: Schema.NullOr(Timestamp), errorCode: Schema.NullOr(Schema.String) });

export type AcquisitionRequest = __TypedOpenapi.Schemas.AcquisitionRequest;
export const AcquisitionRequest = Schema.Struct({ id: Uuid, requestedBy: Uuid, provider: AcquisitionProvider, providerId: Schema.String, query: Schema.NullOr(Schema.String), title: Schema.NullOr(Schema.String), artist: Schema.NullOr(Schema.String), album: Schema.NullOr(Schema.String), status: AcquisitionStatus, progress: Schema.Number, jobId: Schema.NullOr(Uuid), trackId: Schema.NullOr(Uuid), errorCode: Schema.NullOr(AcquisitionErrorCode), createdAt: Timestamp, updatedAt: Timestamp });

export type AcquisitionCreateRequest = __TypedOpenapi.Schemas.AcquisitionCreateRequest;
export const AcquisitionCreateRequest = Schema.Struct({ provider: AcquisitionProvider, providerId: Schema.String, query: Schema.optional(Schema.NullOr(Schema.String)) });

export type AcquisitionAccepted = __TypedOpenapi.Schemas.AcquisitionAccepted;
export const AcquisitionAccepted = Schema.Struct({ requestId: Uuid, jobId: Uuid });

export type AcquisitionDuplicate = __TypedOpenapi.Schemas.AcquisitionDuplicate;
export const AcquisitionDuplicate = Schema.Struct({ trackId: Uuid, errorCode: AcquisitionErrorCode });

export type DiscoverResult = __TypedOpenapi.Schemas.DiscoverResult;
export const DiscoverResult = Schema.Struct({ provider: AcquisitionProvider, providerId: Schema.String, title: Schema.String, artist: Schema.String, album: Schema.NullOr(Schema.String), durationMs: Schema.Int, isrc: Schema.NullOr(Schema.String), year: Schema.NullOr(Schema.Int), coverUrl: Schema.NullOr(Schema.String), qualityHint: Schema.NullOr(Schema.String) });

export type Cover = __TypedOpenapi.Schemas.Cover;
export const Cover = Schema.Struct({ id: Uuid, kind: CoverKind, mimeType: Schema.String, width: Schema.Int, height: Schema.Int, sizeBytes: Schema.Int, etag: Schema.String });

export type CacheEntry = __TypedOpenapi.Schemas.CacheEntry;
export const CacheEntry = Schema.Struct({ id: Uuid, provider: AcquisitionProvider, providerId: Schema.String, path: Schema.String, sizeBytes: Schema.Int, lastAccessedAt: Timestamp, expiresAt: Schema.NullOr(Timestamp) });

export type Play = __TypedOpenapi.Schemas.Play;
export const Play = Schema.Struct({ id: Uuid, userId: Uuid, trackId: Uuid, playedAt: Timestamp, durationPlayedMs: Schema.Int, source: PlaySource, scrobbled: Schema.Boolean });

export type ImportStats = __TypedOpenapi.Schemas.ImportStats;
export const ImportStats = Schema.Struct({ playlists: Schema.Int, tracks: Schema.Int, resolved: Schema.Int, skipped: Schema.Int });

export type UnresolvedTrack = __TypedOpenapi.Schemas.UnresolvedTrack;
export const UnresolvedTrack = Schema.Struct({ title: Schema.String, artist: Schema.String, album: Schema.NullOr(Schema.String), reason: Schema.String });

export type ImportReport = __TypedOpenapi.Schemas.ImportReport;
export const ImportReport = Schema.Struct({ id: Uuid, source: ImportSource, status: JobState, stats: ImportStats, reportId: Uuid, unresolved: Schema.Array(UnresolvedTrack) });

export type ImportRequest = __TypedOpenapi.Schemas.ImportRequest;
export const ImportRequest = Schema.Struct({ headers: Schema.optional(Schema.Record(Schema.String, Schema.String)), takeoutPath: Schema.optional(Schema.String) });

export type ImportAccepted = __TypedOpenapi.Schemas.ImportAccepted;
export const ImportAccepted = Schema.Struct({ importId: Uuid, jobId: Uuid });

export type Health = __TypedOpenapi.Schemas.Health;
export const Health = Schema.Struct({ status: HealthStatus, version: Schema.String, db: ComponentStatus, ffmpeg: ComponentStatus, cacheBytes: Schema.Int, libraryTracks: Schema.Int });

export type Version = __TypedOpenapi.Schemas.Version;
export const Version = Schema.Struct({ version: Schema.String, commit: Schema.String, builtAt: Timestamp, contract: ContractVersion });

export type AuthStatus = __TypedOpenapi.Schemas.AuthStatus;
export const AuthStatus = Schema.Struct({ setupRequired: Schema.Boolean, authenticated: Schema.Boolean, user: Schema.optional(Schema.NullOr(User)) });

export type Me = __TypedOpenapi.Schemas.Me;
export const Me = Schema.Struct({ user: User, csrfToken: Schema.NullOr(Schema.String) });

export type LoginRequest = __TypedOpenapi.Schemas.LoginRequest;
export const LoginRequest = Schema.Struct({ username: Schema.String, password: Schema.String });

export type SetupRequest = __TypedOpenapi.Schemas.SetupRequest;
export const SetupRequest = Schema.Struct({ username: Schema.String, password: Schema.String, displayName: Schema.optional(Schema.String) });

export type CreateUserRequest = __TypedOpenapi.Schemas.CreateUserRequest;
export const CreateUserRequest = Schema.Struct({ username: Schema.String, password: Schema.String, displayName: Schema.optional(Schema.String) });

export type UpdateUserRequest = __TypedOpenapi.Schemas.UpdateUserRequest;
export const UpdateUserRequest = Schema.Struct({ displayName: Schema.optional(Schema.String), password: Schema.optional(Schema.String) });

export type UpdateMeRequest = __TypedOpenapi.Schemas.UpdateMeRequest;
export const UpdateMeRequest = Schema.Struct({ displayName: Schema.optional(Schema.String), currentPassword: Schema.optional(Schema.String), newPassword: Schema.optional(Schema.String) });

export type LibraryFolder = __TypedOpenapi.Schemas.LibraryFolder;
export const LibraryFolder = Schema.Struct({ path: Schema.String, available: Schema.Boolean, missingTracks: Schema.Int });

export type LibraryPaths = __TypedOpenapi.Schemas.LibraryPaths;
export const LibraryPaths = Schema.Struct({ inboxDir: Schema.String, libraryDir: Schema.String, folders: Schema.Array(LibraryFolder), pinned: Schema.Struct({ inboxDir: Schema.Boolean, libraryDir: Schema.Boolean, folders: Schema.Boolean }) });

export type FederationGrant = __TypedOpenapi.Schemas.FederationGrant;
export const FederationGrant = Schema.Struct({ id: Uuid, name: Schema.String, createdAt: Schema.String, lastUsedAt: Schema.NullOr(Schema.String) });

export type FederationPeer = __TypedOpenapi.Schemas.FederationPeer;
export const FederationPeer = Schema.Struct({ id: Uuid, name: Schema.String, url: Schema.String, status: Schema.Literals(["pending", "online", "offline", "unauthorized"]), tracks: Schema.Int, duplicates: Schema.Int, lastSeenAt: Schema.NullOr(Schema.String) });

export type Federation = __TypedOpenapi.Schemas.Federation;
export const Federation = Schema.Struct({ serverId: Uuid, grants: Schema.Array(FederationGrant), peers: Schema.Array(FederationPeer) });

export type FederationGrantCreate = __TypedOpenapi.Schemas.FederationGrantCreate;
export const FederationGrantCreate = Schema.Struct({ name: Schema.String });

export type FederationGrantCreated = __TypedOpenapi.Schemas.FederationGrantCreated;
export const FederationGrantCreated = Schema.Struct({ grant: FederationGrant, token: Schema.String });

export type FederationPeerCreate = __TypedOpenapi.Schemas.FederationPeerCreate;
export const FederationPeerCreate = Schema.Struct({ name: Schema.String, url: Schema.String, token: Schema.String });

export type FederationAlbum = __TypedOpenapi.Schemas.FederationAlbum;
export const FederationAlbum = Schema.Struct({ title: Schema.String, artist: Schema.String, coverId: Schema.NullOr(Uuid) });

export type FederationTrack = __TypedOpenapi.Schemas.FederationTrack;
export const FederationTrack = Schema.Struct({ id: Uuid, title: Schema.String, artists: Schema.Array(Schema.String), album: Schema.NullOr(FederationAlbum), trackNo: Schema.NullOr(Schema.Int), discNo: Schema.NullOr(Schema.Int), durationMs: Schema.Int, format: Schema.Literals(["flac", "m4a", "mp3", "opus", "ogg", "wav"]), bitRate: Schema.NullOr(Schema.Int), sampleRate: Schema.NullOr(Schema.Int), channels: Schema.NullOr(Schema.Int), sizeBytes: Schema.NullOr(Schema.Int), contentHash: Schema.NullOr(Schema.String), explicit: Schema.Boolean, releaseDate: Schema.NullOr(Schema.String), loudnessLufs: Schema.NullOr(Schema.Number), loudnessPeakDb: Schema.NullOr(Schema.Number) });

export type FederationCatalog = __TypedOpenapi.Schemas.FederationCatalog;
export const FederationCatalog = Schema.Struct({ serverId: Uuid, revision: Schema.String, items: Schema.Array(FederationTrack), nextCursor: Schema.NullOr(Uuid) });

export type LibraryPathsUpdate = __TypedOpenapi.Schemas.LibraryPathsUpdate;
export const LibraryPathsUpdate = Schema.Struct({ inboxDir: Schema.optional(Schema.String), libraryDir: Schema.optional(Schema.String), folders: Schema.optional(Schema.Array(Schema.String)) });

export type ScanRequest = __TypedOpenapi.Schemas.ScanRequest;
export const ScanRequest = Schema.Struct({ paths: Schema.optional(Schema.Array(Schema.String)), full: Boolean_default_false_prop });

export type LibraryExport = __TypedOpenapi.Schemas.LibraryExport;
export const LibraryExport = Schema.Struct({ version: Schema.Int, exportedAt: Timestamp, facets: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)), tags: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)), tracks: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)), assertions: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)), playlists: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)), views: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) });

export type LibraryStats = __TypedOpenapi.Schemas.LibraryStats;
export const LibraryStats = Schema.Struct({ tracks: Schema.Int, missingTracks: Schema.Int, albums: Schema.Int, artists: Schema.Int, tags: Schema.Int, playlists: Schema.Int, totalBytes: Schema.Int, totalDurationMs: Schema.Int, lastScanAt: Schema.NullOr(Timestamp) });

export type SearchTopResult = __TypedOpenapi.Schemas.SearchTopResult;
export const SearchTopResult = Schema.Struct({ type: Schema.Literals(["track", "album", "artist", "tag"]), id: Uuid });

export type List = __TypedOpenapi.Schemas.List;
export const List = Schema.Struct({ items: Schema.Array(Schema.Unknown), total: Schema.Int, limit: Schema.Int, offset: Schema.Int });

export type TrackList = __TypedOpenapi.Schemas.TrackList;
export const TrackList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Track) })).fields));

export type AlbumList = __TypedOpenapi.Schemas.AlbumList;
export const AlbumList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Album) })).fields));

export type ArtistList = __TypedOpenapi.Schemas.ArtistList;
export const ArtistList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Artist) })).fields));

export type TagList = __TypedOpenapi.Schemas.TagList;
export const TagList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Tag) })).fields));

export type SearchResponse = __TypedOpenapi.Schemas.SearchResponse;
export const SearchResponse = Schema.Struct({ query: Schema.String, topResult: Schema.NullOr(SearchTopResult), tracks: TrackList, albums: AlbumList, artists: ArtistList, tags: TagList });

export type SearchProviderName = __TypedOpenapi.Schemas.SearchProviderName;
export const SearchProviderName = Schema.Literals(["deezer", "musicbrainz", "discogs"]);

export type RemoteAcquisition = __TypedOpenapi.Schemas.RemoteAcquisition;
export const RemoteAcquisition = Schema.Struct({ via: Schema.Literals(["streamrip", "lidarr"]), reference: Schema.String });

export type RemoteTrack = __TypedOpenapi.Schemas.RemoteTrack;
export const RemoteTrack = Schema.Struct({ provider: SearchProviderName, providerId: Schema.String, title: Schema.String, artists: Schema.Array(Schema.String), album: Schema.NullOr(Schema.String), durationMs: Schema.NullOr(Schema.Int), isrc: Schema.NullOr(Schema.String), url: Schema.String, coverUrl: Schema.NullOr(Schema.String), ownedId: Schema.NullOr(Uuid), acquisition: Schema.NullOr(RemoteAcquisition) });

export type RemoteAlbum = __TypedOpenapi.Schemas.RemoteAlbum;
export const RemoteAlbum = Schema.Struct({ provider: SearchProviderName, providerId: Schema.String, title: Schema.String, artists: Schema.Array(Schema.String), year: Schema.NullOr(Schema.Int), releaseType: Schema.NullOr(Schema.String), trackCount: Schema.NullOr(Schema.Int), url: Schema.String, coverUrl: Schema.NullOr(Schema.String), ownedId: Schema.NullOr(Uuid), acquisition: Schema.NullOr(RemoteAcquisition) });

export type RemoteArtist = __TypedOpenapi.Schemas.RemoteArtist;
export const RemoteArtist = Schema.Struct({ provider: SearchProviderName, providerId: Schema.String, name: Schema.String, disambiguation: Schema.NullOr(Schema.String), url: Schema.String, imageUrl: Schema.NullOr(Schema.String), ownedId: Schema.NullOr(Uuid) });

export type RemoteSearchResponse = __TypedOpenapi.Schemas.RemoteSearchResponse;
export const RemoteSearchResponse = Schema.Struct({ query: Schema.String, provider: SearchProviderName, tracks: Schema.Array(RemoteTrack), albums: Schema.Array(RemoteAlbum), artists: Schema.Array(RemoteArtist) });

export type QueryRequest = __TypedOpenapi.Schemas.QueryRequest;
export const QueryRequest = Schema.Struct({ query: Schema.String, limit: Int_default_200_prop, offset: Int_default_0_prop });

export type QueryResult = __TypedOpenapi.Schemas.QueryResult;
export const QueryResult = Schema.Struct({ query: Schema.String, sort: Schema.String, items: Schema.Array(Track), total: Schema.Int, limit: Schema.Int, offset: Schema.Int, special: Schema.optional(Schema.Array(SpecialFilter)) });

export type TagWriteRequest = __TypedOpenapi.Schemas.TagWriteRequest;
export const TagWriteRequest = Schema.Struct({ assertions: Schema.Array(AssertionInput) });

export type CreateTagRequest = __TypedOpenapi.Schemas.CreateTagRequest;
export const CreateTagRequest = Schema.Struct({ facet: FacetName, slug: Schema.String, name: Schema.String, color: Schema.optional(Schema.NullOr(Schema.String)), hidden: Boolean_default_false_prop, valueType: Schema.optional(TagValueType), parents: Schema.optional(Schema.Array(Uuid)), aliases: Schema.optional(Schema.Array(Schema.String)) });

export type UpdateTagRequest = __TypedOpenapi.Schemas.UpdateTagRequest;
export const UpdateTagRequest = Schema.Struct({ name: Schema.optional(Schema.String), color: Schema.optional(Schema.NullOr(Schema.String)), hidden: Schema.optional(Schema.Boolean) });

export type AliasInput = __TypedOpenapi.Schemas.AliasInput;
export const AliasInput = Schema.Struct({ alias: Schema.String });

export type ParentsInput = __TypedOpenapi.Schemas.ParentsInput;
export const ParentsInput = Schema.Struct({ parents: Schema.Array(Uuid) });

export type TagBulkTarget = __TypedOpenapi.Schemas.TagBulkTarget;
export const TagBulkTarget = Schema.Struct({ type: TargetType, id: Uuid });

export type BulkTagRequest = __TypedOpenapi.Schemas.BulkTagRequest;
export const BulkTagRequest = Schema.Struct({ targets: Schema.Array(TagBulkTarget), add: Schema.Array(Uuid), remove: Schema.Array(Uuid) });

export type BulkTagResult = __TypedOpenapi.Schemas.BulkTagResult;
export const BulkTagResult = Schema.Struct({ updated: Schema.Int });

export type CreatePlaylistRequest = __TypedOpenapi.Schemas.CreatePlaylistRequest;
export const CreatePlaylistRequest = Schema.Struct({ name: Schema.String, description: Schema.optional(Schema.NullOr(Schema.String)), mode: Schema.optional(PlaylistMode), rule: Schema.optional(Schema.NullOr(Schema.String)), coverId: Schema.optional(Schema.NullOr(Uuid)), sortHint: Schema.optional(Schema.String), items: Schema.optional(Schema.Array(PlaylistItemInput)), folderId: Schema.optional(Schema.NullOr(Uuid)) });

export type UpdatePlaylistRequest = __TypedOpenapi.Schemas.UpdatePlaylistRequest;
export const UpdatePlaylistRequest = Schema.Struct({ name: Schema.optional(Schema.String), description: Schema.optional(Schema.NullOr(Schema.String)), mode: Schema.optional(PlaylistMode), rule: Schema.optional(Schema.NullOr(Schema.String)), coverId: Schema.optional(Schema.NullOr(Uuid)), sortHint: Schema.optional(Schema.String), folderId: Schema.optional(Schema.NullOr(Uuid)) });

export type CreatePlaylistFolderRequest = __TypedOpenapi.Schemas.CreatePlaylistFolderRequest;
export const CreatePlaylistFolderRequest = Schema.Struct({ name: Schema.String, position: Schema.optional(Schema.Number) });

export type UpdatePlaylistFolderRequest = __TypedOpenapi.Schemas.UpdatePlaylistFolderRequest;
export const UpdatePlaylistFolderRequest = Schema.Struct({ name: Schema.optional(Schema.String), position: Schema.optional(Schema.Number) });

export type UpdatePlaylistItemRequest = __TypedOpenapi.Schemas.UpdatePlaylistItemRequest;
export const UpdatePlaylistItemRequest = Schema.Struct({ position: Schema.optional(Schema.Number), origin: Schema.optional(PlaylistItemOrigin) });

export type CreateViewRequest = __TypedOpenapi.Schemas.CreateViewRequest;
export const CreateViewRequest = Schema.Struct({ name: Schema.String, query: Schema.String, sort: Schema.optional(Schema.NullOr(Schema.String)) });

export type UpdateViewRequest = __TypedOpenapi.Schemas.UpdateViewRequest;
export const UpdateViewRequest = Schema.Struct({ name: Schema.optional(Schema.String), query: Schema.optional(Schema.String), sort: Schema.optional(Schema.NullOr(Schema.String)) });

export type ScrobbleRequest = __TypedOpenapi.Schemas.ScrobbleRequest;
export const ScrobbleRequest = Schema.Struct({ trackId: Uuid, playedAt: Timestamp, durationPlayedMs: Schema.Int, source: PlaySource });

export type ScrobbleSettingsUpdate = __TypedOpenapi.Schemas.ScrobbleSettingsUpdate;
export const ScrobbleSettingsUpdate = Schema.Struct({ enabled: Schema.optional(Schema.Boolean), listenbrainzToken: Schema.optional(Schema.NullOr(Schema.String)) });

export type LastfmStart = __TypedOpenapi.Schemas.LastfmStart;
export const LastfmStart = Schema.Struct({ url: Schema.String });

export type LastfmFinish = __TypedOpenapi.Schemas.LastfmFinish;
export const LastfmFinish = Schema.Struct({ token: Schema.String });

export type CachePurgeResult = __TypedOpenapi.Schemas.CachePurgeResult;
export const CachePurgeResult = Schema.Struct({ purged: Schema.Int, freedBytes: Schema.Int });

export type UserList = __TypedOpenapi.Schemas.UserList;
export const UserList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(User) })).fields));

export type VideoList = __TypedOpenapi.Schemas.VideoList;
export const VideoList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Video) })).fields));

export type FacetList = __TypedOpenapi.Schemas.FacetList;
export const FacetList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Facet) })).fields));

export type AssertionViewList = __TypedOpenapi.Schemas.AssertionViewList;
export const AssertionViewList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(AssertionView) })).fields));

export type PlaylistList = __TypedOpenapi.Schemas.PlaylistList;
export const PlaylistList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Playlist) })).fields));

export type PlaylistFolderList = __TypedOpenapi.Schemas.PlaylistFolderList;
export const PlaylistFolderList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(PlaylistFolder) })).fields));

export type PlaylistItemList = __TypedOpenapi.Schemas.PlaylistItemList;
export const PlaylistItemList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(PlaylistItemDetail) })).fields));

export type SavedViewList = __TypedOpenapi.Schemas.SavedViewList;
export const SavedViewList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(SavedView) })).fields));

export type PluginAction = __TypedOpenapi.Schemas.PluginAction;
export const PluginAction = Schema.Struct({ name: Schema.String, description: Schema.String });

export type PluginTheme = __TypedOpenapi.Schemas.PluginTheme;
export const PluginTheme = Schema.Struct({ id: Schema.String, name: Schema.String, colorScheme: Schema.Literals(["dark", "light"]), themeColor: Schema.optional(Schema.String), tokens: Schema.Record(Schema.String, Schema.String), css: Schema.optional(Schema.String) });

export type PluginUiSlot = __TypedOpenapi.Schemas.PluginUiSlot;
export const PluginUiSlot = Schema.Struct({ slot: Schema.Literals(["sidebar.footer", "player.badge", "home.banner", "settings.banner"]), title: Schema.String, body: Schema.optional(Schema.String), badge: Schema.optional(Schema.String), href: Schema.optional(Schema.String), action: Schema.optional(Schema.String), actionLabel: Schema.optional(Schema.String) });

export type PluginUi = __TypedOpenapi.Schemas.PluginUi;
export const PluginUi = Schema.Struct({ css: Schema.optional(Schema.String), slots: Schema.optional(Schema.Array(PluginUiSlot)) });

export type PluginInfo = __TypedOpenapi.Schemas.PluginInfo;
export const PluginInfo = Schema.Struct({ id: Schema.String, name: Schema.String, version: Schema.String, description: Schema.String, enabled: Schema.Boolean, actions: Schema.Array(PluginAction), themes: Schema.optional(Schema.Array(PluginTheme)), ui: Schema.optional(PluginUi) });

export type PluginList = __TypedOpenapi.Schemas.PluginList;
export const PluginList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(PluginInfo) })).fields));

export type PluginActionRequest = __TypedOpenapi.Schemas.PluginActionRequest;
export const PluginActionRequest = Schema.Struct({ input: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)) });

export type PluginActionResult = __TypedOpenapi.Schemas.PluginActionResult;
export const PluginActionResult = Schema.Struct({ ok: Schema.Boolean, result: Schema.optional(Schema.Unknown) });

export type JobList = __TypedOpenapi.Schemas.JobList;
export const JobList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Job) })).fields));

export type AcquisitionRequestList = __TypedOpenapi.Schemas.AcquisitionRequestList;
export const AcquisitionRequestList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(AcquisitionRequest) })).fields));

export type DiscoverResultList = __TypedOpenapi.Schemas.DiscoverResultList;
export const DiscoverResultList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(DiscoverResult) })).fields));

export type CacheList = __TypedOpenapi.Schemas.CacheList;
export const CacheList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(CacheEntry) })).fields));

export type PlayList = __TypedOpenapi.Schemas.PlayList;
export const PlayList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(Play) })).fields));

export type ImportList = __TypedOpenapi.Schemas.ImportList;
export const ImportList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(ImportReport) })).fields));

export type LidarrProfile = __TypedOpenapi.Schemas.LidarrProfile;
export const LidarrProfile = Schema.Struct({ id: Schema.Int, name: Schema.String });

export type LidarrStatus = __TypedOpenapi.Schemas.LidarrStatus;
export const LidarrStatus = Schema.Struct({ pinned: Schema.Boolean, profilesPinned: Schema.Boolean, state: Schema.Literals(["unconfigured", "ok", "unreachable"]), url: Schema.NullOr(Schema.String), version: Schema.NullOr(Schema.String), rootFolder: Schema.NullOr(Schema.String), detail: Schema.NullOr(Schema.String), qualityProfileId: Schema.Int, metadataProfileId: Schema.Int, qualityProfiles: Schema.Array(LidarrProfile), metadataProfiles: Schema.Array(LidarrProfile) });

export type LastfmStatus = __TypedOpenapi.Schemas.LastfmStatus;
export const LastfmStatus = Schema.Struct({ configured: Schema.Boolean, pinned: Schema.Boolean });

export type DiscogsStatus = __TypedOpenapi.Schemas.DiscogsStatus;
export const DiscogsStatus = Schema.Struct({ configured: Schema.Boolean, pinned: Schema.Boolean });

export type SearchIntegrationStatus = __TypedOpenapi.Schemas.SearchIntegrationStatus;
export const SearchIntegrationStatus = Schema.Struct({ providers: Schema.Array(Schema.Literals(["deezer", "musicbrainz", "discogs"])), musicbrainzContact: Schema.String, pinned: Schema.Boolean });

export type ListenbrainzIntegrationStatus = __TypedOpenapi.Schemas.ListenbrainzIntegrationStatus;
export const ListenbrainzIntegrationStatus = Schema.Struct({ apiUrl: Schema.String, labsUrl: Schema.String, recommendationsEnabled: Schema.Boolean, pinned: Schema.Boolean });

export type LyricsIntegrationStatus = __TypedOpenapi.Schemas.LyricsIntegrationStatus;
export const LyricsIntegrationStatus = Schema.Struct({ online: Schema.Boolean, pinned: Schema.Boolean });

export type IntegrationsStatus = __TypedOpenapi.Schemas.IntegrationsStatus;
export const IntegrationsStatus = Schema.Struct({ lidarr: LidarrStatus, lastfm: LastfmStatus, discogs: DiscogsStatus, search: SearchIntegrationStatus, listenbrainz: ListenbrainzIntegrationStatus, lyrics: LyricsIntegrationStatus });

export type LidarrSettingsUpdate = __TypedOpenapi.Schemas.LidarrSettingsUpdate;
export const LidarrSettingsUpdate = Schema.Struct({ url: Schema.String, apiKey: Schema.optional(Schema.String), rootFolder: Schema.optional(Schema.String), qualityProfileId: Schema.optional(Schema.Int), metadataProfileId: Schema.optional(Schema.Int) });

export type LastfmSettingsUpdate = __TypedOpenapi.Schemas.LastfmSettingsUpdate;
export const LastfmSettingsUpdate = Schema.Struct({ apiKey: Schema.String, sharedSecret: Schema.String });

export type DiscogsSettingsUpdate = __TypedOpenapi.Schemas.DiscogsSettingsUpdate;
export const DiscogsSettingsUpdate = Schema.Struct({ token: Schema.String });

export type SearchSettingsUpdate = __TypedOpenapi.Schemas.SearchSettingsUpdate;
export const SearchSettingsUpdate = Schema.Struct({ providers: Schema.Array(Schema.Literals(["deezer", "musicbrainz", "discogs"])), musicbrainzContact: Schema.optional(Schema.String) });

export type DiscogsDiscoverItem = __TypedOpenapi.Schemas.DiscogsDiscoverItem;
export const DiscogsDiscoverItem = Schema.Struct({ id: Schema.String, type: Schema.Literals(["master", "release", "artist"]), title: Schema.String, artists: Schema.Array(Schema.String), year: Schema.NullOr(Schema.Int), genres: Schema.Array(Schema.String), styles: Schema.Array(Schema.String), label: Schema.NullOr(Schema.String), format: Schema.NullOr(Schema.String), country: Schema.NullOr(Schema.String), coverUrl: Schema.NullOr(Schema.String), url: Schema.String, ownedId: Schema.NullOr(Schema.String) });

export type DiscogsDiscoverResponse = __TypedOpenapi.Schemas.DiscogsDiscoverResponse;
export const DiscogsDiscoverResponse = Schema.Struct({ items: Schema.Array(DiscogsDiscoverItem) });

export type ListenbrainzSettingsUpdate = __TypedOpenapi.Schemas.ListenbrainzSettingsUpdate;
export const ListenbrainzSettingsUpdate = Schema.Struct({ apiUrl: Schema.String, labsUrl: Schema.String, recommendationsEnabled: Schema.Boolean });

export type LyricsSettingsUpdate = __TypedOpenapi.Schemas.LyricsSettingsUpdate;
export const LyricsSettingsUpdate = Schema.Struct({ online: Schema.Boolean });

export type ApiTokenScope = __TypedOpenapi.Schemas.ApiTokenScope;
export const ApiTokenScope = Schema.Literals(["read", "write", "full"]);

export type ApiToken = __TypedOpenapi.Schemas.ApiToken;
export const ApiToken = Schema.Struct({ id: Uuid, name: Schema.String, scope: ApiTokenScope, createdAt: Schema.String, expiresAt: Schema.NullOr(Schema.String), lastUsedAt: Schema.NullOr(Schema.String), lastUsedAddress: Schema.NullOr(Schema.String), allowedNetworks: Schema.Array(Schema.String), parentId: Schema.NullOr(Uuid), fromServerKey: Schema.Boolean });

export type ApiTokenList = __TypedOpenapi.Schemas.ApiTokenList;
export const ApiTokenList = Schema.Struct({ items: Schema.Array(ApiToken) });

export type ApiTokenCreate = __TypedOpenapi.Schemas.ApiTokenCreate;
export const ApiTokenCreate = Schema.Struct({ name: Schema.String, scope: ApiTokenScope, expiresInDays: Schema.NullOr(Schema.Int), allowedNetworks: Schema.optional(Schema.Array(Schema.String)), currentPassword: Schema.optional(Schema.String) });

export type ApiTokenCreated = __TypedOpenapi.Schemas.ApiTokenCreated;
export const ApiTokenCreated = Schema.Struct({ apiToken: ApiToken, token: Schema.String });

export type SecurityEventKind = __TypedOpenapi.Schemas.SecurityEventKind;
export const SecurityEventKind = Schema.Literals(["token_created", "token_revoked", "token_new_address", "token_refused_address", "server_key_changed", "password_changed", "subsonic_password_set", "subsonic_password_removed", "account_created", "account_password_reset", "account_deleted", "federation_grant_created", "federation_grant_revoked"]);

export type SecurityEvent = __TypedOpenapi.Schemas.SecurityEvent;
export const SecurityEvent = Schema.Struct({ id: Uuid, kind: SecurityEventKind, actor: Schema.Struct({ kind: Schema.Literals(["session", "api_token", "server_key"]), tokenId: Schema.NullOr(Schema.String), name: Schema.NullOr(Schema.String) }), address: Schema.NullOr(Schema.String), subject: Schema.NullOr(Schema.String), createdAt: Schema.String, seenAt: Schema.NullOr(Schema.String) });

export type SecurityEventList = __TypedOpenapi.Schemas.SecurityEventList;
export const SecurityEventList = List.mapFields(Struct.assign((Schema.Struct({ items: Schema.Array(SecurityEvent) })).fields));

export type SecurityAlerts = __TypedOpenapi.Schemas.SecurityAlerts;
export const SecurityAlerts = Schema.Struct({ events: Schema.Array(SecurityEvent), expiringTokens: Schema.Array(ApiToken) });

export type SecurityAlertsSeen = __TypedOpenapi.Schemas.SecurityAlertsSeen;
export const SecurityAlertsSeen = Schema.Struct({ eventIds: Schema.Array(Uuid) });

export type ServerKeyAccess = __TypedOpenapi.Schemas.ServerKeyAccess;
export const ServerKeyAccess = Schema.Literals(["off", "read", "write", "full"]);

export type ServerKey = __TypedOpenapi.Schemas.ServerKey;
export const ServerKey = Schema.Struct({ configured: Schema.Boolean, access: ServerKeyAccess, maxAccess: ServerKeyAccess });

export type ServerKeyUpdate = __TypedOpenapi.Schemas.ServerKeyUpdate;
export const ServerKeyUpdate = Schema.Struct({ access: ServerKeyAccess });

export type SubsonicSettings = __TypedOpenapi.Schemas.SubsonicSettings;
export const SubsonicSettings = Schema.Struct({ configured: Schema.Boolean, username: Schema.String, restPath: Schema.Literal("/rest"), createdAt: Schema.NullOr(Timestamp) });

export type SubsonicPassword = __TypedOpenapi.Schemas.SubsonicPassword;
export const SubsonicPassword = Schema.Struct({ username: Schema.String, password: Schema.String, createdAt: Timestamp });

// </Schemas>

  
  
  