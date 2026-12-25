import { Clock, Effect, Option, Predicate } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { getArtist } from "../library/read-artists.ts";
import { setFavorites } from "../repositories/annotations.ts";
import * as playlists from "../repositories/playlists.ts";
import * as state from "../repositories/subsonic-state.ts";
import * as repository from "../repositories/subsonic.ts";
import * as users from "../repositories/users.ts";
import { recordPlay } from "../scrobble/record-play.ts";
import { loadAlbums, loadChildren } from "./browse.ts";
import { toAlbumDirectoryChild, toArtist, toArtistId3, toSubsonicPlaylist } from "./mapping.ts";
import {
  notAuthorized,
  notFound,
  requiredParam,
  subsonicError,
  SubsonicErrorCode,
  type SubsonicParams,
} from "./model.ts";
import { SubsonicNowPlaying } from "./now-playing.ts";

interface AnnotationContext {
  readonly params: SubsonicParams;
  readonly user: users.UserRow;
  readonly config: ServerConfigShape;
}

const MAX_PLAYED_AT_MS = 253_402_300_799_000;

const decodeTime = (raw: string | undefined): number | null => {
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 && value <= MAX_PLAYED_AT_MS ? value : null;
};

const isoOf = (millis: number): string =>
  new Date(Math.floor(millis / 1000) * 1000).toISOString().replace(".000Z", "Z");

const requireTracks = (ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const existing = yield* repository.existingTrackIds(ids);
    if (ids.some((id) => !existing.has(id))) return yield* notFound("Song");
  });

const setStars = (context: AnnotationContext, starred: boolean) =>
  Effect.gen(function* () {
    const rawIds = [...new Set(context.params.all("id"))];
    const albumIds = [...new Set(context.params.all("albumId"))];
    const artistIds = [...new Set(context.params.all("artistId"))];
    if (rawIds.length === 0 && albumIds.length === 0 && artistIds.length === 0) {
      yield* requiredParam(context.params, "id");
    }
    const existingTracks = yield* repository.existingTrackIds(rawIds);
    const unresolvedAfterTracks = rawIds.filter((id) => !existingTracks.has(id));
    const existingAlbums = yield* state.existingAlbumIds([...albumIds, ...unresolvedAfterTracks]);
    const unresolvedAfterAlbums = unresolvedAfterTracks.filter((id) => !existingAlbums.has(id));
    const existingArtists = yield* state.existingArtistIds([
      ...artistIds,
      ...unresolvedAfterAlbums,
    ]);

    if (albumIds.some((id) => !existingAlbums.has(id))) return yield* notFound("Album");
    if (artistIds.some((id) => !existingArtists.has(id))) return yield* notFound("Artist");
    if (unresolvedAfterAlbums.some((id) => !existingArtists.has(id))) {
      return yield* notFound("Item");
    }

    yield* setFavorites({
      userId: context.user.id,
      favorite: starred,
      targets: [
        ...[...existingTracks].map((targetId) => ({ targetType: "track" as const, targetId })),
        ...[...existingAlbums].map((targetId) => ({ targetType: "album" as const, targetId })),
        ...[...existingArtists].map((targetId) => ({ targetType: "artist" as const, targetId })),
      ],
    });
    return {};
  });

export const star = Effect.fn("Subsonic.star")(function* (context: AnnotationContext) {
  return yield* setStars(context, true);
});

export const unstar = Effect.fn("Subsonic.unstar")(function* (context: AnnotationContext) {
  return yield* setStars(context, false);
});

const loadStarredEntities = (userId: string) =>
  Effect.gen(function* () {
    const artistIds = yield* state.starredArtistIds(userId);
    const artists = yield* Effect.forEach(artistIds, (artistId) => getArtist(artistId));
    const artistAnnotations = yield* state.artistAnnotations({ userId, artistIds });
    const albumIds = yield* state.starredAlbumIds(userId);
    const albums = yield* repository.albumsByIds({ ids: albumIds, userId });
    const song = yield* loadChildren({
      trackIds: yield* repository.starredTrackIds(userId),
      userId,
    });
    return { artists, artistAnnotations, albums, song };
  });

export const getStarred = Effect.fn("Subsonic.getStarred")(function* (context: AnnotationContext) {
  const loaded = yield* loadStarredEntities(context.user.id);
  return {
    starred: {
      artist: loaded.artists.map((artist) =>
        toArtist(artist, loaded.artistAnnotations.get(artist.id)),
      ),
      album: loaded.albums.map(toAlbumDirectoryChild),
      song: loaded.song,
    },
  };
});

export const getStarred2 = Effect.fn("Subsonic.getStarred2")(function* (
  context: AnnotationContext,
) {
  const loaded = yield* loadStarredEntities(context.user.id);
  return {
    starred2: {
      artist: loaded.artists.map((artist) =>
        toArtistId3(artist, loaded.artistAnnotations.get(artist.id)),
      ),
      album: yield* loadAlbums({
        ids: loaded.albums.map((album) => album.id),
        userId: context.user.id,
      }),
      song: loaded.song,
    },
  };
});

export const setRating = Effect.fn("Subsonic.setRating")(function* (context: AnnotationContext) {
  const id = yield* requiredParam(context.params, "id");
  const rawRating = yield* requiredParam(context.params, "rating");
  if (!/^[0-5]$/u.test(rawRating)) {
    return yield* subsonicError(
      SubsonicErrorCode.generic,
      "Parameter rating must be an integer between 0 and 5",
    );
  }
  const rating = Number(rawRating);
  if ((yield* repository.existingTrackIds([id])).has(id)) {
    yield* state.setTrackRating({ userId: context.user.id, trackId: id, rating });
    return {};
  }
  if ((yield* state.existingAlbumIds([id])).has(id)) {
    yield* state.setAlbumRating({ userId: context.user.id, albumId: id, rating });
    return {};
  }
  if ((yield* state.existingArtistIds([id])).has(id)) {
    yield* state.setArtistRating({ userId: context.user.id, artistId: id, rating });
    return {};
  }
  return yield* notFound("Item");
});

export const scrobble = Effect.fn("Subsonic.scrobble")(function* (context: AnnotationContext) {
  const ids = context.params.all("id");
  if (ids.length === 0) yield* requiredParam(context.params, "id");
  const durations = yield* repository.trackDurations(ids);
  if (ids.some((id) => !durations.has(id))) return yield* notFound("Song");
  if (context.params.first("submission") === "false") {
    const nowPlaying = yield* SubsonicNowPlaying;
    const trackId = ids.at(-1);
    if (trackId !== undefined) {
      yield* nowPlaying.record({
        userId: context.user.id,
        username: context.user.username,
        trackId,
        durationMs: durations.get(trackId) ?? 0,
        clientName: context.params.first("c") ?? "subsonic",
      });
    }
    return {};
  }
  const times = context.params.all("time");
  const now = yield* Clock.currentTimeMillis;
  yield* Effect.forEach(ids, (trackId, index) =>
    recordPlay({
      userId: context.user.id,
      config: context.config,
      trackId,
      playedAt: isoOf(decodeTime(times[index]) ?? now),
      durationPlayedMs: durations.get(trackId) ?? 0,
      source: "api",
    }),
  );
  return {};
});

export const getNowPlaying = Effect.fn("Subsonic.getNowPlaying")(function* (
  context: AnnotationContext,
) {
  const nowPlaying = yield* SubsonicNowPlaying;
  const items = yield* nowPlaying.listForUser(context.user.id);
  if (items.length === 0) return { nowPlaying: { entry: [] } };
  const children = yield* loadChildren({
    trackIds: [...new Set(items.map((item) => item.trackId))],
    userId: context.user.id,
  });
  const byId = new Map<string, (typeof children)[number]>();
  for (const child of children) {
    if (Predicate.isString(child["id"])) byId.set(child["id"], child);
  }
  return {
    nowPlaying: {
      entry: items.flatMap((item) => {
        const child = byId.get(item.trackId);
        if (child === undefined) return [];
        return [
          {
            ...child,
            username: item.username,
            minutesAgo: item.minutesAgo,
            playerId: item.playerId,
            playerName: item.playerName,
          },
        ];
      }),
    },
  };
});

const requireOwnUsername = (context: AnnotationContext) =>
  Effect.gen(function* () {
    const requested = context.params.first("username");
    if (
      requested !== undefined &&
      requested.toLowerCase() !== context.user.username.toLowerCase()
    ) {
      return yield* notAuthorized("Playlists of another user are not available");
    }
  });

export const getPlaylists = Effect.fn("Subsonic.getPlaylists")(function* (
  context: AnnotationContext,
) {
  yield* requireOwnUsername(context);
  const listed = yield* playlists.listPlaylists({
    ownerId: context.user.id,
    sort: "name",
    limit: Number.MAX_SAFE_INTEGER,
    offset: 0,
  });
  return {
    playlists: {
      playlist: listed.items.map((playlist) => toSubsonicPlaylist(playlist, context.user.username)),
    },
  };
});

const playlistWithEntries = (input: { readonly userId: string; readonly playlistId: string }) =>
  Effect.gen(function* () {
    const resolved = yield* playlists.getResolved(input.userId, input.playlistId);
    if (Option.isNone(resolved)) return yield* notFound("Playlist");
    const entry = yield* loadChildren({
      trackIds: resolved.value.items.map((item) => item.trackId),
      userId: input.userId,
    });
    return { playlist: resolved.value.playlist, entry };
  });

const playlistResponse = (input: { readonly user: users.UserRow; readonly playlistId: string }) =>
  Effect.gen(function* () {
    const loaded = yield* playlistWithEntries({
      userId: input.user.id,
      playlistId: input.playlistId,
    });
    return {
      playlist: {
        ...toSubsonicPlaylist(loaded.playlist, input.user.username),
        entry: loaded.entry,
      },
    };
  });

export const getPlaylist = Effect.fn("Subsonic.getPlaylist")(function* (
  context: AnnotationContext,
) {
  const id = yield* requiredParam(context.params, "id");
  return yield* playlistResponse({ user: context.user, playlistId: id });
});

const requireManualPlaylist = (input: { readonly userId: string; readonly playlistId: string }) =>
  Effect.gen(function* () {
    const row = yield* playlists.playlistById(input.userId, input.playlistId);
    if (Option.isNone(row)) return yield* notFound("Playlist");
    if (row.value.mode !== "manual") {
      return yield* notAuthorized("Only manual playlists can be replaced from Subsonic clients");
    }
  });

const requireEditablePlaylist = (input: { readonly userId: string; readonly playlistId: string }) =>
  Effect.gen(function* () {
    const row = yield* playlists.playlistById(input.userId, input.playlistId);
    if (Option.isNone(row)) return yield* notFound("Playlist");
    if (row.value.mode === "auto") {
      return yield* notAuthorized("Automatic playlists are read-only from Subsonic clients");
    }
    return row.value.mode;
  });

const currentTrackIds = (input: { readonly userId: string; readonly playlistId: string }) =>
  Effect.gen(function* () {
    const resolved = yield* playlists.getResolved(input.userId, input.playlistId);
    if (Option.isNone(resolved)) return yield* notFound("Playlist");
    return resolved.value.items.map((item) => item.trackId);
  });

const resolvedTrackIds = (input: { readonly userId: string; readonly playlistId: string }) =>
  Effect.gen(function* () {
    const resolved = yield* playlists.getResolved(input.userId, input.playlistId);
    if (Option.isNone(resolved)) return yield* notFound("Playlist");
    return resolved.value.items;
  });

const updateHybridPlaylistItems = (input: {
  readonly userId: string;
  readonly playlistId: string;
  readonly added: ReadonlyArray<string>;
  readonly removed: ReadonlySet<number>;
}) =>
  Effect.gen(function* () {
    const target = { ownerId: input.userId, playlistId: input.playlistId };
    const exclude = (trackId: string) =>
      playlists.addPlaylistItem({ ...target, trackId, position: null, origin: "exclusion" });
    const items = yield* resolvedTrackIds(input);
    const unpinned: Array<string> = [];
    for (const [index, item] of items.entries()) {
      if (!input.removed.has(index)) continue;
      if (item.origin !== "pin") {
        yield* exclude(item.trackId);
        continue;
      }
      yield* playlists.removePlaylistItem({ ...target, trackId: item.trackId });
      unpinned.push(item.trackId);
    }
    if (unpinned.length > 0) {
      const stillListed = new Set((yield* resolvedTrackIds(input)).map((item) => item.trackId));
      for (const trackId of unpinned) {
        if (stillListed.has(trackId)) yield* exclude(trackId);
      }
    }
    for (const trackId of input.added) {
      yield* playlists.removePlaylistItem({ ...target, trackId });
      yield* playlists.addPlaylistItem({ ...target, trackId, position: null, origin: "pin" });
    }
  });

export const createPlaylist = Effect.fn("Subsonic.createPlaylist")(function* (
  context: AnnotationContext,
) {
  const songIds = [...new Set(context.params.all("songId"))];
  yield* requireTracks(songIds);
  const playlistId = context.params.first("playlistId");
  if (playlistId !== undefined && playlistId.length > 0) {
    yield* requireManualPlaylist({ userId: context.user.id, playlistId });
    yield* repository.replaceManualPlaylistItems({
      ownerId: context.user.id,
      playlistId,
      trackIds: songIds,
    });
    return yield* playlistResponse({ user: context.user, playlistId });
  }
  const name = yield* requiredParam(context.params, "name");
  const created = yield* playlists.createPlaylist({
    ownerId: context.user.id,
    name,
    description: null,
    mode: "manual",
    rule: null,
    coverId: null,
    sortHint: null,
    items: songIds.map((trackId, position) => ({ trackId, position, origin: "manual" })),
  });
  if (Option.isNone(created)) return yield* notFound("Playlist");
  return yield* playlistResponse({ user: context.user, playlistId: created.value.id });
});

export const updatePlaylist = Effect.fn("Subsonic.updatePlaylist")(function* (
  context: AnnotationContext,
) {
  const playlistId = yield* requiredParam(context.params, "playlistId");
  const mode = yield* requireEditablePlaylist({ userId: context.user.id, playlistId });
  const name = context.params.first("name");
  const comment = context.params.first("comment");
  const added = [...new Set(context.params.all("songIdToAdd"))];
  const removed = new Set(context.params.all("songIndexToRemove").map(Number));
  yield* requireTracks(added);
  yield* repository.inTransaction(
    Effect.gen(function* () {
      if (name !== undefined || comment !== undefined) {
        yield* playlists.updatePlaylist({
          ownerId: context.user.id,
          playlistId,
          name: name === undefined || name.length === 0 ? undefined : name,
          description: comment === undefined ? undefined : comment.length === 0 ? null : comment,
          mode: undefined,
          rule: undefined,
          coverId: undefined,
          sortHint: undefined,
        });
      }
      if (added.length === 0 && removed.size === 0) return;
      if (mode === "hybrid") {
        yield* updateHybridPlaylistItems({ userId: context.user.id, playlistId, added, removed });
        return;
      }
      const current = yield* currentTrackIds({ userId: context.user.id, playlistId });
      const kept = current.filter((_, index) => !removed.has(index));
      yield* repository.replaceManualPlaylistItems({
        ownerId: context.user.id,
        playlistId,
        trackIds: [...new Set([...kept, ...added])],
      });
    }),
  );
  return {};
});

export const deletePlaylist = Effect.fn("Subsonic.deletePlaylist")(function* (
  context: AnnotationContext,
) {
  const id = yield* requiredParam(context.params, "id");
  const deleted = yield* playlists.deletePlaylist(context.user.id, id);
  if (!deleted) return yield* notFound("Playlist");
  return {};
});

export const toSubsonicUser = (user: Pick<users.UserRow, "username" | "role">) => ({
  username: user.username,
  scrobblingEnabled: true,
  adminRole: user.role === "owner",
  settingsRole: true,
  downloadRole: true,
  uploadRole: false,
  playlistRole: true,
  coverArtRole: false,
  commentRole: false,
  podcastRole: false,
  streamRole: true,
  jukeboxRole: false,
  shareRole: true,
  videoConversionRole: false,
  folder: [1],
});

export const getUser = Effect.fn("Subsonic.getUser")(function* (context: AnnotationContext) {
  const username = yield* requiredParam(context.params, "username");
  if (username.toLowerCase() === context.user.username.toLowerCase()) {
    return { user: toSubsonicUser(context.user) };
  }
  if (context.user.role !== "owner")
    return yield* notAuthorized("Only the owner reads other users");
  const other = yield* users.findUserByUsername(username);
  if (Option.isNone(other)) return yield* notFound("User");
  return { user: toSubsonicUser(other.value) };
});
