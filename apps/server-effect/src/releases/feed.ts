import { Clock, Effect } from "effect";
import {
  lidarrConfigured,
  listCalendarAlbums,
  listLidarrArtists,
  resolveLidarrArtist,
} from "../acquisition/lidarr.ts";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { httpError } from "../http/problem.ts";
import { comparableName } from "../library/comparable-name.ts";
import {
  albumIdsByMbid,
  followedArtists,
  ownedAlbumsOf,
  type FollowedArtist,
} from "../repositories/artist-follows.ts";
import {
  musicbrainzIdentities,
  releasesOfMusicbrainzArtists,
} from "../repositories/musicbrainz-releases.ts";
import { musicbrainzEnabled } from "./refresh.ts";
import { calendarDay, DAY_MS, inWindow, type ReleaseWindow } from "./window.ts";

type ArtistState = "tracked" | "pending" | "ambiguous" | "not_found";

interface FoundRelease {
  readonly provider: "lidarr" | "musicbrainz";
  readonly providerId: string;
  readonly title: string;
  readonly releaseType: string;
  readonly releaseDate: string | null;
  readonly artistId: string;
}

interface SourceFeed {
  readonly states: ReadonlyMap<string, ArtistState>;
  readonly releases: ReadonlyArray<FoundRelease>;
}

const emptyFeed: SourceFeed = { states: new Map(), releases: [] };

const localsByForeign = (
  matches: ReadonlyArray<{ readonly artistId: string; readonly foreignId: string | null }>,
) => {
  const locals = new Map<string, Array<string>>();
  for (const match of matches) {
    if (match.foreignId === null) continue;
    locals.set(match.foreignId, [...(locals.get(match.foreignId) ?? []), match.artistId]);
  }
  return locals;
};

const lidarrFeed = Effect.fn("ReleaseFeed.lidarr")(function* (input: {
  readonly config: ServerConfigShape;
  readonly artists: ReadonlyArray<FollowedArtist>;
  readonly window: ReleaseWindow;
}) {
  const known = yield* listLidarrArtists(input.config);
  const matches = input.artists.map((artist) => ({
    artistId: artist.id,
    match: resolveLidarrArtist(known, artist),
  }));
  const states = new Map(
    matches.map(({ artistId, match }): readonly [string, ArtistState] => {
      if (match._tag === "unique") return [artistId, "tracked"];
      return [artistId, match._tag === "ambiguous" ? "ambiguous" : "not_found"];
    }),
  );
  const locals = localsByForeign(
    matches.map(({ artistId, match }) => ({
      artistId,
      foreignId: match._tag === "unique" ? match.foreignArtistId : null,
    })),
  );
  if (locals.size === 0) return { states, releases: [] };
  const albums = yield* listCalendarAlbums({
    config: input.config,
    start: `${input.window.from}T00:00:00Z`,
    end: `${input.window.to}T23:59:59Z`,
  });
  const releases = albums.flatMap((album) =>
    (locals.get(album.foreignArtistId) ?? []).map((artistId): FoundRelease => ({
      provider: "lidarr",
      providerId: album.foreignAlbumId,
      title: album.title,
      releaseType: album.albumType.toLowerCase(),
      releaseDate: album.releaseDate,
      artistId,
    })),
  );
  return { states, releases };
});

type Identities = Effect.Success<ReturnType<typeof musicbrainzIdentities>>;

const musicbrainzState = (identity: ReturnType<Identities["get"]>): ArtistState => {
  if (identity === undefined) return "pending";
  if (identity.state !== "identified") return identity.state;
  return identity.listed ? "tracked" : "pending";
};

const musicbrainzFeed = Effect.fn("ReleaseFeed.musicbrainz")(function* (input: {
  readonly artists: ReadonlyArray<FollowedArtist>;
  readonly identities: Identities;
}) {
  const locals = localsByForeign(
    input.artists.map((artist) => ({
      artistId: artist.id,
      foreignId: input.identities.get(artist.id)?.mbid ?? null,
    })),
  );
  const rows = yield* releasesOfMusicbrainzArtists([...locals.keys()]);
  return {
    states: new Map(
      input.artists.map((artist) => [artist.id, musicbrainzState(input.identities.get(artist.id))]),
    ),
    releases: rows.flatMap((row) =>
      (locals.get(row.artistMbid) ?? []).map((artistId): FoundRelease => ({
        provider: "musicbrainz",
        providerId: row.releaseGroupId,
        title: row.title,
        releaseType: row.releaseType,
        releaseDate: row.releaseDate,
        artistId,
      })),
    ),
  };
});

const STATE_PRIORITY: ReadonlyArray<ArtistState> = ["tracked", "pending", "ambiguous", "not_found"];

const mergedState = (input: {
  readonly artistId: string;
  readonly sources: ReadonlyArray<SourceFeed>;
}): ArtistState => {
  const states = input.sources.map((source) => source.states.get(input.artistId));
  return STATE_PRIORITY.find((state) => states.includes(state)) ?? "not_found";
};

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

export const listFollowedReleases = Effect.fn("ReleaseFeed.list")(function* (input: {
  readonly config: ServerConfigShape;
  readonly userId: string;
  readonly pastDays: number;
  readonly futureDays: number;
}) {
  const withLidarr = lidarrConfigured(input.config);
  const withMusicbrainz = musicbrainzEnabled(input.config);
  if (!withLidarr && !withMusicbrainz) {
    return yield* Effect.fail(
      httpError({
        status: 503,
        code: "provider_unavailable",
        detail: "neither MusicBrainz nor Lidarr is enabled on this server",
      }),
    );
  }
  const now = yield* Clock.currentTimeMillis;
  const today = calendarDay(now);
  const window = {
    from: calendarDay(now - input.pastDays * DAY_MS),
    to: calendarDay(now + input.futureDays * DAY_MS),
  };
  const follows = yield* followedArtists(input.userId);
  const identities: Identities = withMusicbrainz
    ? yield* musicbrainzIdentities(follows.map((follow) => follow.id))
    : new Map();
  const musicbrainz = withMusicbrainz
    ? yield* musicbrainzFeed({ artists: follows, identities })
    : emptyFeed;
  const lidarrCall = lidarrFeed({
    config: input.config,
    artists: follows.map((follow) => ({
      ...follow,
      mbid: identities.get(follow.id)?.mbid ?? follow.mbid,
    })),
    window,
  });
  const lidarrOrNothing = withMusicbrainz
    ? lidarrCall.pipe(
        Effect.catchTag("HttpError", (error) =>
          Effect.logWarning("releases.lidarr_unavailable", error).pipe(Effect.as(emptyFeed)),
        ),
      )
    : lidarrCall;
  const lidarr = withLidarr ? yield* lidarrOrNothing : emptyFeed;

  const names = new Map(follows.map((follow) => [follow.id, follow.name]));
  const unique = new Map<string, FoundRelease>();
  for (const release of [...musicbrainz.releases, ...lidarr.releases]) {
    const key = `${release.artistId} ${release.providerId}`;
    const releaseDate = release.releaseDate ?? unique.get(key)?.releaseDate ?? null;
    unique.set(key, { ...release, releaseDate });
  }
  const releases = [...unique.values()].filter(({ releaseDate }) =>
    inWindow({ releaseDate, window }),
  );
  const owned = yield* ownedAlbumsOf([...new Set(releases.map((release) => release.artistId))]);
  const byMbid = yield* albumIdsByMbid(releases.map((release) => release.providerId));
  const siteUrl = new URL(input.config.musicbrainzApiUrl).origin;
  const items = releases.map((release) => {
    const title = comparableName(release.title);
    const sameTitle = owned.find(
      (album) => album.artist_id === release.artistId && comparableName(album.title) === title,
    );
    const albumId = byMbid.get(release.providerId) ?? sameTitle?.album_id ?? null;
    return {
      provider: release.provider,
      providerId: release.providerId,
      title: release.title,
      releaseType: release.releaseType,
      releaseDate: release.releaseDate,
      upcoming: release.releaseDate !== null && release.releaseDate > today,
      artist: { id: release.artistId, name: names.get(release.artistId) ?? "" },
      owned: albumId !== null,
      albumId,
      requestable: withLidarr && albumId === null,
      url: `${siteUrl}/release-group/${encodeURIComponent(release.providerId)}`,
    };
  });
  const sources = [musicbrainz, lidarr];
  return {
    ...window,
    items: items.toSorted(releaseOrder),
    artists: follows.map((follow) => ({
      artistId: follow.id,
      name: follow.name,
      state: mergedState({ artistId: follow.id, sources }),
    })),
  };
});
