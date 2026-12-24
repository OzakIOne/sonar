import { Effect, type FileSystem, type PlatformError } from "effect";
import type { HttpPlatform, HttpServerRequest, HttpServerResponse } from "effect/http";
import type { SqlClient } from "effect/sql";
import type { SqlError } from "effect/sql/SqlError";
import type { ServerConfigShape } from "../auth/server-config.ts";
import type { RowDecodeError } from "../db/decode.ts";
import type { HttpError } from "../http/problem.ts";
import type { BackgroundRuntime } from "../background/runtime.ts";
import type { PluginHost } from "../plugins/host.ts";
import type { UserRow } from "../repositories/users.ts";
import * as admin from "./admin.ts";
import * as annotation from "./annotation.ts";
import * as browse from "./browse.ts";
import * as info from "./info.ts";
import * as media from "./media.ts";
import {
  SubsonicErrorCode,
  type SubsonicError,
  type SubsonicObject,
  type SubsonicParams,
} from "./model.ts";
import type { SubsonicNowPlaying } from "./now-playing.ts";
import * as queue from "./queue.ts";

export interface SubsonicMethodContext {
  readonly params: SubsonicParams;
  readonly user: UserRow;
  readonly config: ServerConfigShape;
  readonly request: HttpServerRequest.HttpServerRequest;
}

type SubsonicRequirements =
  | SqlClient.SqlClient
  | FileSystem.FileSystem
  | HttpPlatform.HttpPlatform
  | PluginHost
  | BackgroundRuntime
  | SubsonicNowPlaying;

export type SubsonicMethodError =
  | SubsonicError
  | HttpError
  | RowDecodeError
  | SqlError
  | PlatformError.PlatformError;

type SubsonicMethod = (
  context: SubsonicMethodContext,
) => Effect.Effect<
  SubsonicObject | HttpServerResponse.HttpServerResponse,
  SubsonicMethodError,
  SubsonicRequirements
>;

const OPEN_SUBSONIC_EXTENSIONS = [
  { name: "formPost", versions: [1] },
  { name: "apiKeyAuthentication", versions: [1] },
  { name: "songLyrics", versions: [1] },
  { name: "indexBasedQueue", versions: [1] },
  { name: "topSongsByArtistId", versions: [1] },
  { name: "transcodeOffset", versions: [1] },
];

export const publicSubsonicMethods = {
  getOpenSubsonicExtensions: () =>
    Effect.succeed({ openSubsonicExtensions: OPEN_SUBSONIC_EXTENSIONS }),
};

export const emptySubsonicMethods: Readonly<Record<string, () => SubsonicObject>> = {
  getVideos: () => ({ videos: {} }),
  getPodcasts: () => ({ podcasts: { channel: [] } }),
  getNewestPodcasts: () => ({ newestPodcasts: { episode: [] } }),
  getChatMessages: () => ({ chatMessages: { chatMessage: [] } }),
};

export const refusedSubsonicMethods: Readonly<
  Record<string, { readonly code: SubsonicError["code"]; readonly message: string }>
> = {
  getVideoInfo: { code: SubsonicErrorCode.notFound, message: "Video not found" },
  getSonicSimilarTracks: {
    code: SubsonicErrorCode.generic,
    message: "Sonic similarity is not supported",
  },
  findSonicPath: {
    code: SubsonicErrorCode.generic,
    message: "Sonic similarity is not supported",
  },
  hls: { code: SubsonicErrorCode.generic, message: "HLS is not supported" },
  getCaptions: { code: SubsonicErrorCode.notFound, message: "Video not found" },
  getAvatar: { code: SubsonicErrorCode.notFound, message: "Avatar not found" },
  reportPlayback: {
    code: SubsonicErrorCode.generic,
    message: "Playback reports are not supported",
  },
  getPodcastEpisode: { code: SubsonicErrorCode.notFound, message: "Podcast episode not found" },
  refreshPodcasts: { code: SubsonicErrorCode.generic, message: "Podcasts are not supported" },
  createPodcastChannel: { code: SubsonicErrorCode.generic, message: "Podcasts are not supported" },
  deletePodcastChannel: { code: SubsonicErrorCode.generic, message: "Podcasts are not supported" },
  deletePodcastEpisode: { code: SubsonicErrorCode.generic, message: "Podcasts are not supported" },
  downloadPodcastEpisode: {
    code: SubsonicErrorCode.generic,
    message: "Podcasts are not supported",
  },
  jukeboxControl: { code: SubsonicErrorCode.notAuthorized, message: "Jukebox is not available" },
  addChatMessage: { code: SubsonicErrorCode.generic, message: "Chat is not supported" },
  getTranscodeDecision: {
    code: SubsonicErrorCode.generic,
    message: "Transcoding negotiation is not supported",
  },
  getTranscodeStream: {
    code: SubsonicErrorCode.generic,
    message: "Transcoding negotiation is not supported",
  },
};

const withUser =
  (
    method: (input: {
      readonly params: SubsonicParams;
      readonly userId: string;
    }) => Effect.Effect<SubsonicObject, SubsonicMethodError, SqlClient.SqlClient>,
  ): SubsonicMethod =>
  (context) =>
    method({ params: context.params, userId: context.user.id });

export const subsonicMethods: Readonly<Record<string, SubsonicMethod>> = {
  ping: () => Effect.succeed({}),
  getLicense: () => Effect.succeed({ license: { valid: true } }),
  tokenInfo: (context) => Effect.succeed({ tokenInfo: { username: context.user.username } }),
  getMusicFolders: browse.getMusicFolders,
  getIndexes: withUser(browse.getIndexes),
  getArtists: withUser(browse.getArtists),
  getArtist: withUser(browse.getArtistDetail),
  getAlbum: withUser(browse.getAlbumDetail),
  getSong: withUser(browse.getSong),
  getMusicDirectory: withUser(browse.getMusicDirectory),
  getArtistInfo: withUser(info.getArtistInfo),
  getArtistInfo2: withUser(info.getArtistInfo2),
  getAlbumInfo: withUser(info.getAlbumInfo),
  getAlbumInfo2: withUser(info.getAlbumInfo2),
  getSimilarSongs: withUser(info.getSimilarSongs),
  getSimilarSongs2: withUser(info.getSimilarSongs2),
  getTopSongs: withUser(info.getTopSongs),
  getAlbumList: withUser(browse.getAlbumList),
  getAlbumList2: withUser(browse.getAlbumList2),
  getRandomSongs: withUser(browse.getRandomSongs),
  search: withUser(browse.search),
  search2: withUser(browse.search2),
  search3: withUser(browse.search3),
  getGenres: browse.getGenres,
  getSongsByGenre: withUser(browse.getSongsByGenre),
  stream: media.stream,
  download: media.download,
  getCoverArt: media.getCoverArt,
  getLyrics: media.getLyrics,
  getLyricsBySongId: media.getLyricsBySongId,
  star: annotation.star,
  unstar: annotation.unstar,
  getStarred: annotation.getStarred,
  getStarred2: annotation.getStarred2,
  setRating: annotation.setRating,
  scrobble: annotation.scrobble,
  getNowPlaying: annotation.getNowPlaying,
  getPlayQueue: queue.getPlayQueue,
  savePlayQueue: queue.savePlayQueue,
  getPlayQueueByIndex: queue.getPlayQueueByIndex,
  savePlayQueueByIndex: queue.savePlayQueueByIndex,
  getBookmarks: queue.getBookmarks,
  createBookmark: queue.createBookmark,
  deleteBookmark: queue.deleteBookmark,
  getPlaylists: annotation.getPlaylists,
  getPlaylist: annotation.getPlaylist,
  createPlaylist: annotation.createPlaylist,
  updatePlaylist: annotation.updatePlaylist,
  deletePlaylist: annotation.deletePlaylist,
  getShares: admin.getShares,
  createShare: admin.createShare,
  updateShare: admin.updateShare,
  deleteShare: admin.deleteShare,
  getInternetRadioStations: admin.getInternetRadioStations,
  createInternetRadioStation: admin.createInternetRadioStation,
  updateInternetRadioStation: admin.updateInternetRadioStation,
  deleteInternetRadioStation: admin.deleteInternetRadioStation,
  getUser: annotation.getUser,
  getUsers: admin.getUsers,
  createUser: admin.createUser,
  updateUser: admin.updateUser,
  deleteUser: admin.deleteUser,
  changePassword: admin.changePassword,
  getScanStatus: admin.getScanStatus,
  startScan: admin.startScan,
};
