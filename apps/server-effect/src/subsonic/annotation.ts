import { Clock, Effect, Metric, Option } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { BackgroundRuntime } from "../background/runtime.ts";
import { scrobbleDeliveries } from "../observability/metrics.ts";
import { PluginHost } from "../plugins/host.ts";
import * as playlists from "../repositories/playlists.ts";
import * as repository from "../repositories/subsonic.ts";
import { setTrackFavorite } from "../repositories/track-favorites.ts";
import * as users from "../repositories/users.ts";
import { deliverForUser } from "../scrobble/delivery.ts";
import { recordScrobble } from "../scrobble/service.ts";
import { loadChildren } from "./browse.ts";
import { toSubsonicPlaylist } from "./mapping.ts";
import {
  notAuthorized,
  notFound,
  requiredParam,
  subsonicError,
  SubsonicErrorCode,
  type SubsonicParams,
} from "./model.ts";

interface AnnotationContext {
  readonly params: SubsonicParams;
  readonly user: users.UserRow;
  readonly config: ServerConfigShape;
}

const decodeTime = (raw: string | undefined): number | null => {
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
};

const isoOf = (millis: number): string =>
  new Date(Math.floor(millis / 1000) * 1000).toISOString().replace(".000Z", "Z");

const requireTracks = (ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const existing = yield* repository.existingTrackIds(ids);
    if (ids.some((id) => !existing.has(id))) return yield* notFound("Song");
  });

const setStars = (context: AnnotationContext, favorite: boolean) =>
  Effect.gen(function* () {
    if (context.params.all("albumId").length > 0 || context.params.all("artistId").length > 0) {
      return yield* subsonicError(
        SubsonicErrorCode.generic,
        "Only songs can be starred on this server",
      );
    }
    const ids = [...new Set(context.params.all("id"))];
    if (ids.length === 0) yield* requiredParam(context.params, "id");
    yield* requireTracks(ids);
    yield* Effect.forEach(ids, (trackId) =>
      setTrackFavorite({ userId: context.user.id, trackId, favorite }),
    );
    return {};
  });

export const star = Effect.fn("Subsonic.star")(function* (context: AnnotationContext) {
  return yield* setStars(context, true);
});

export const unstar = Effect.fn("Subsonic.unstar")(function* (context: AnnotationContext) {
  return yield* setStars(context, false);
});

export const getStarred2 = Effect.fn("Subsonic.getStarred2")(function* (
  context: AnnotationContext,
) {
  const song = yield* loadChildren({
    trackIds: yield* repository.starredTrackIds(context.user.id),
    userId: context.user.id,
  });
  return { starred2: { artist: [], album: [], song } };
});

export const scrobble = Effect.fn("Subsonic.scrobble")(function* (context: AnnotationContext) {
  const ids = context.params.all("id");
  if (ids.length === 0) yield* requiredParam(context.params, "id");
  if (context.params.first("submission") === "false") return {};
  const times = context.params.all("time");
  const now = yield* Clock.currentTimeMillis;
  const durations = yield* repository.trackDurations(ids);
  if (ids.some((id) => !durations.has(id))) return yield* notFound("Song");
  const recorded = yield* Effect.forEach(ids, (trackId, index) =>
    recordScrobble({
      userId: context.user.id,
      secret: context.config.secret,
      trackId,
      playedAt: isoOf(decodeTime(times[index]) ?? now),
      durationPlayedMs: durations.get(trackId) ?? 0,
      source: "api",
    }),
  );
  const plugins = yield* PluginHost;
  yield* Effect.forEach(recorded, (entry) =>
    Effect.forkDetach(
      plugins
        .emit("play.recorded", {
          playId: entry.play.id,
          trackId: entry.play.trackId,
          userId: context.user.id,
          playedAt: entry.play.playedAt,
          durationPlayedMs: entry.play.durationPlayedMs,
          source: entry.play.source,
        })
        .pipe(Effect.timeout("2 seconds"), Effect.ignore),
    ),
  );
  if (recorded.some((entry) => entry.queued > 0) && !context.config.scrobbleOffline) {
    const background = yield* BackgroundRuntime;
    yield* background.spawn(
      deliverForUser({ userId: context.user.id, config: context.config }).pipe(
        Effect.withSpan("scrobble.deliver"),
        Effect.tap((result) => Metric.update(scrobbleDeliveries, result.delivered + result.failed)),
      ),
    );
  }
  return {};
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
      return yield* notAuthorized("Rule playlists are read-only from Subsonic clients");
    }
  });

const currentTrackIds = (input: { readonly userId: string; readonly playlistId: string }) =>
  Effect.gen(function* () {
    const resolved = yield* playlists.getResolved(input.userId, input.playlistId);
    if (Option.isNone(resolved)) return yield* notFound("Playlist");
    return resolved.value.items.map((item) => item.trackId);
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
  yield* requireManualPlaylist({ userId: context.user.id, playlistId });
  const name = context.params.first("name");
  const comment = context.params.first("comment");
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
  const added = context.params.all("songIdToAdd");
  const removed = new Set(context.params.all("songIndexToRemove").map(Number));
  if (added.length === 0 && removed.size === 0) return {};
  yield* requireTracks(added);
  const current = yield* currentTrackIds({ userId: context.user.id, playlistId });
  const kept = current.filter((_, index) => !removed.has(index));
  yield* repository.replaceManualPlaylistItems({
    ownerId: context.user.id,
    playlistId,
    trackIds: [...new Set([...kept, ...added])],
  });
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

const toSubsonicUser = (user: users.UserRow) => ({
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
  shareRole: false,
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
