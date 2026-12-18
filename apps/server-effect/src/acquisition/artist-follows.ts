import { Clock, Effect, Option } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { httpError } from "../http/problem.ts";
import { artistsByIds } from "../library/read-artists.ts";
import {
  albumIdsByMbid,
  followArtist,
  followedArtists,
  listFollowPage,
  ownedAlbumsOf,
  unfollowArtist,
} from "../repositories/artist-follows.ts";
import {
  lidarrConfigured,
  listCalendarAlbums,
  listLidarrArtists,
  resolveLidarrArtist,
  trackLidarrArtist,
  type LidarrAlbum,
} from "./lidarr.ts";

const DAY_MS = 86_400_000;

type LidarrFollowSync =
  | "tracked"
  | "not_configured"
  | "not_found"
  | "unavailable"
  | "owner_required"
  | "ambiguous";

const outcome = (value: LidarrFollowSync): LidarrFollowSync => value;

const artistNotFound = () =>
  httpError({ status: 404, code: "artist_not_found", detail: "Unknown artist" });

const syncWithLidarr = Effect.fn("ArtistFollows.syncLidarr")(function* (input: {
  readonly config: ServerConfigShape;
  readonly isOwner: boolean;
  readonly artistId: string;
}) {
  if (!lidarrConfigured(input.config)) return outcome("not_configured");
  if (!input.isOwner) return outcome("owner_required");
  const [artist] = yield* artistsByIds([input.artistId]);
  if (artist === undefined) return yield* Effect.fail(artistNotFound());
  return yield* trackLidarrArtist({
    config: input.config,
    mbid: artist.mbid,
    name: artist.name,
  }).pipe(
    Effect.map(outcome),
    Effect.catchTag("HttpError", () => Effect.succeed(outcome("unavailable"))),
  );
});

export const followArtistForAccount = Effect.fn("ArtistFollows.followForAccount")(
  function* (input: {
    readonly config: ServerConfigShape;
    readonly userId: string;
    readonly isOwner: boolean;
    readonly artistId: string;
  }) {
    const followedAt = yield* followArtist({ userId: input.userId, artistId: input.artistId });
    if (Option.isNone(followedAt)) return yield* Effect.fail(artistNotFound());
    const lidarr: LidarrFollowSync = yield* syncWithLidarr(input);
    return { artistId: input.artistId, followedAt: followedAt.value, lidarr };
  },
);

export const unfollowArtistForAccount = Effect.fn("ArtistFollows.unfollowForAccount")(
  function* (input: { readonly userId: string; readonly artistId: string }) {
    const exists = yield* unfollowArtist(input);
    if (!exists) return yield* Effect.fail(artistNotFound());
  },
);

export const listArtistFollows = Effect.fn("ArtistFollows.list")(function* (input: {
  readonly userId: string;
  readonly limit: number;
  readonly offset: number;
}) {
  const page = yield* listFollowPage(input);
  const artists = yield* artistsByIds(page.rows.map((row) => row.artistId));
  const byId = new Map(artists.map((artist) => [artist.id, artist]));
  return {
    items: page.rows.flatMap((row) => {
      const artist = byId.get(row.artistId);
      return artist === undefined ? [] : [{ artist, followedAt: row.followedAt }];
    }),
    total: page.total,
    limit: input.limit,
    offset: input.offset,
  };
});

const calendarDay = (millis: number): string => new Date(millis).toISOString().slice(0, 10);

const inWindow = (album: LidarrAlbum, window: { readonly from: string; readonly to: string }) =>
  album.releaseDate === null ||
  (album.releaseDate >= window.from && album.releaseDate <= window.to);

const releaseOrder = (
  left: { readonly upcoming: boolean; readonly releaseDate: string | null; readonly title: string },
  right: {
    readonly upcoming: boolean;
    readonly releaseDate: string | null;
    readonly title: string;
  },
): number => {
  if (left.upcoming !== right.upcoming) return left.upcoming ? -1 : 1;
  const leftDate = left.releaseDate ?? "";
  const rightDate = right.releaseDate ?? "";
  if (leftDate !== rightDate) {
    const ascending = leftDate < rightDate ? -1 : 1;
    return left.upcoming ? ascending : -ascending;
  }
  return left.title.localeCompare(right.title);
};

export const listFollowedReleases = Effect.fn("ArtistFollows.releases")(function* (input: {
  readonly config: ServerConfigShape;
  readonly userId: string;
  readonly pastDays: number;
  readonly futureDays: number;
}) {
  if (!lidarrConfigured(input.config)) {
    return yield* Effect.fail(
      httpError({ status: 503, code: "provider_unavailable", detail: "lidarr is not configured" }),
    );
  }
  const now = yield* Clock.currentTimeMillis;
  const today = calendarDay(now);
  const window = {
    from: calendarDay(now - input.pastDays * DAY_MS),
    to: calendarDay(now + input.futureDays * DAY_MS),
  };
  const follows = yield* followedArtists(input.userId);
  const known = yield* listLidarrArtists(input.config);
  const foreignToLocal = new Map<string, Array<{ readonly id: string; readonly name: string }>>();
  const artists = follows.map((follow) => {
    const match = resolveLidarrArtist(known, follow);
    if (match._tag === "unique") {
      const locals = foreignToLocal.get(match.foreignArtistId) ?? [];
      locals.push({ id: follow.id, name: follow.name });
      foreignToLocal.set(match.foreignArtistId, locals);
    }
    return { artistId: follow.id, name: follow.name, tracked: match._tag === "unique" };
  });
  if (foreignToLocal.size === 0) return { ...window, items: [], artists };
  const albums = yield* listCalendarAlbums({
    config: input.config,
    start: `${window.from}T00:00:00Z`,
    end: `${window.to}T23:59:59Z`,
  });
  const releases = albums.flatMap((album) =>
    inWindow(album, window)
      ? (foreignToLocal.get(album.foreignArtistId) ?? []).map((artist) => ({ album, artist }))
      : [],
  );
  const owned = yield* ownedAlbumsOf([...new Set(releases.map((release) => release.artist.id))]);
  const byMbid = yield* albumIdsByMbid(releases.map((release) => release.album.foreignAlbumId));
  const items = releases.map(({ album, artist }) => {
    const sameTitle = owned.find(
      (candidate) =>
        candidate.artist_id === artist.id &&
        candidate.title.toLowerCase() === album.title.toLowerCase(),
    );
    const albumId = byMbid.get(album.foreignAlbumId) ?? sameTitle?.album_id ?? null;
    return {
      provider: "lidarr" as const,
      providerId: album.foreignAlbumId,
      title: album.title,
      releaseType: album.albumType.toLowerCase(),
      releaseDate: album.releaseDate,
      upcoming: album.releaseDate !== null && album.releaseDate > today,
      artist: { id: artist.id, name: artist.name },
      owned: albumId !== null,
      albumId,
    };
  });
  return { ...window, items: items.toSorted(releaseOrder), artists };
});
