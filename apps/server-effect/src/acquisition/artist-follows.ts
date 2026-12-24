import { Effect, Option } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { httpError } from "../http/problem.ts";
import { artistsByIds } from "../library/read-artists.ts";
import { followArtist, listFollowPage, unfollowArtist } from "../repositories/artist-follows.ts";
import { musicbrainzIdentities } from "../repositories/musicbrainz-releases.ts";
import { lidarrConfigured, trackLidarrArtist } from "./lidarr.ts";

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
  const identities = yield* musicbrainzIdentities([artist.id]);
  return yield* trackLidarrArtist({
    config: input.config,
    mbid: identities.get(artist.id)?.mbid ?? artist.mbid,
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
