import { Effect, type FileSystem } from "effect";
import type { HttpPlatform, HttpServerRequest, HttpServerResponse } from "effect/http";
import type { SqlClient } from "effect/sql";
import type { ServerConfigShape } from "../auth/server-config.ts";
import type { BackgroundRuntime } from "../background/runtime.ts";
import type { PluginHost } from "../plugins/host.ts";
import type { UserRow } from "../repositories/users.ts";
import * as annotation from "./annotation.ts";
import * as browse from "./browse.ts";
import * as media from "./media.ts";
import type { SubsonicObject, SubsonicParams } from "./model.ts";

interface SubsonicMethodContext {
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
  | BackgroundRuntime;

type SubsonicMethod = (
  context: SubsonicMethodContext,
) => Effect.Effect<
  SubsonicObject | HttpServerResponse.HttpServerResponse,
  unknown,
  SubsonicRequirements
>;

const OPEN_SUBSONIC_EXTENSIONS = [
  { name: "formPost", versions: [1] },
  { name: "apiKeyAuthentication", versions: [1] },
  { name: "songLyrics", versions: [1] },
];

export const publicSubsonicMethods = {
  getOpenSubsonicExtensions: () =>
    Effect.succeed({ openSubsonicExtensions: OPEN_SUBSONIC_EXTENSIONS }),
};

const withUser =
  (
    method: (input: {
      readonly params: SubsonicParams;
      readonly userId: string;
    }) => Effect.Effect<SubsonicObject, unknown, SqlClient.SqlClient>,
  ): SubsonicMethod =>
  (context) =>
    method({ params: context.params, userId: context.user.id });

export const subsonicMethods: Readonly<Record<string, SubsonicMethod>> = {
  ping: () => Effect.succeed({}),
  getLicense: () => Effect.succeed({ license: { valid: true } }),
  getMusicFolders: browse.getMusicFolders,
  getIndexes: withUser(browse.getIndexes),
  getArtists: browse.getArtists,
  getArtist: (context) => browse.getArtistDetail(context.params),
  getAlbum: withUser(browse.getAlbumDetail),
  getSong: withUser(browse.getSong),
  getMusicDirectory: withUser(browse.getMusicDirectory),
  getAlbumList: withUser(browse.getAlbumList),
  getAlbumList2: withUser(browse.getAlbumList2),
  getRandomSongs: withUser(browse.getRandomSongs),
  search3: withUser(browse.search3),
  getGenres: browse.getGenres,
  getSongsByGenre: withUser(browse.getSongsByGenre),
  stream: media.stream,
  download: media.download,
  getCoverArt: media.getCoverArt,
  getLyricsBySongId: media.getLyricsBySongId,
  star: annotation.star,
  unstar: annotation.unstar,
  getStarred2: annotation.getStarred2,
  scrobble: annotation.scrobble,
  getPlaylists: annotation.getPlaylists,
  getPlaylist: annotation.getPlaylist,
  createPlaylist: annotation.createPlaylist,
  updatePlaylist: annotation.updatePlaylist,
  deletePlaylist: annotation.deletePlaylist,
  getUser: annotation.getUser,
};
