import { Array as Arr, Clock, Context, Duration, Effect, Layer, Queue, Result } from "effect";
import { integrationConfig } from "../auth/integration-settings.ts";
import { type ServerConfigShape } from "../auth/server-config.ts";
import { BackgroundRuntime } from "../background/runtime.ts";
import { ownedAlbumsOf } from "../repositories/artist-follows.ts";
import {
  forgetUnfollowedArtists,
  listDueArtists,
  replaceReleases,
  saveArtistIdentity,
  type DueArtist,
} from "../repositories/musicbrainz-releases.ts";
import { MusicBrainzLimiter } from "../search/musicbrainz-limiter.ts";
import { identifyArtist, listReleases, type MusicbrainzCatalog } from "./musicbrainz-catalog.ts";
import { calendarDay, DAY_MS, MAX_WINDOW_DAYS } from "./window.ts";

const RELEASES_TTL_MS = 12 * 3_600_000;
const IDENTITY_RETRY_MS = 7 * DAY_MS;
const ARTISTS_PER_SEARCH = 25;
const MAX_CONSECUTIVE_FAILURES = 3;
const MBID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/iu;
const IDLE_WAIT = Duration.hours(1);
const FAILURE_WAIT = Duration.minutes(5);

export const musicbrainzEnabled = (config: ServerConfigShape): boolean =>
  config.searchProviders.includes("musicbrainz");

/** Wakes the refresh loop, so a new follow does not wait for the next round. */
export class ReleaseRefreshSignal extends Context.Service<
  ReleaseRefreshSignal,
  { readonly request: Effect.Effect<void>; readonly next: Effect.Effect<void> }
>()("sonar/releases/ReleaseRefreshSignal") {
  static readonly layer = Layer.effect(
    ReleaseRefreshSignal,
    Effect.gen(function* () {
      const queue = yield* Queue.sliding<void>(1);
      return {
        request: Queue.offer(queue, undefined).pipe(Effect.asVoid),
        next: Queue.take(queue),
      };
    }),
  );
}

const identityOf = Effect.fn("ReleaseRefresh.identity")(function* (input: {
  readonly catalog: MusicbrainzCatalog;
  readonly artist: DueArtist;
}) {
  const { artist } = input;
  const taggedMbid =
    artist.tagged_mbid !== null && MBID.test(artist.tagged_mbid) ? artist.tagged_mbid : null;
  if (artist.known_mbid !== null && (taggedMbid ?? artist.known_mbid) === artist.known_mbid)
    return artist.known_mbid;
  const albums = taggedMbid === null ? yield* ownedAlbumsOf([artist.id]) : [];
  const identity =
    taggedMbid === null
      ? yield* identifyArtist({
          catalog: input.catalog,
          name: artist.name,
          albumTitles: albums.map((album) => album.title),
        })
      : { state: "identified" as const, mbid: taggedMbid };
  const checkedAt = new Date(yield* Clock.currentTimeMillis).toISOString();
  yield* saveArtistIdentity({ artistId: artist.id, identity, checkedAt });
  return identity.mbid;
});

export const refreshReleases = Effect.fn("ReleaseRefresh.round")(function* (
  catalog: MusicbrainzCatalog,
) {
  yield* forgetUnfollowedArtists();
  const now = yield* Clock.currentTimeMillis;
  const due = yield* listDueArtists({
    releasesBefore: new Date(now - RELEASES_TTL_MS).toISOString(),
    identityBefore: new Date(now - IDENTITY_RETRY_MS).toISOString(),
  });
  let failures = 0;
  let consecutiveFailures = 0;
  // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- a chunk is only read when the previous one succeeded
  for (const artists of Arr.chunksOf(due, ARTISTS_PER_SEARCH)) {
    const mbids = new Set<string>();
    // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- repeated failures stop the round
    for (const artist of artists) {
      const mbid = yield* identityOf({ catalog, artist }).pipe(Effect.result);
      if (Result.isSuccess(mbid)) {
        consecutiveFailures = 0;
        if (mbid.success !== null) mbids.add(mbid.success);
        continue;
      }
      failures += 1;
      consecutiveFailures += 1;
      yield* Effect.logWarning("releases.identity_failed", mbid.failure);
      if (consecutiveFailures === MAX_CONSECUTIVE_FAILURES) return { failures };
    }
    if (mbids.size === 0) continue;
    const artistMbids = [...mbids];
    const releases = yield* listReleases({
      catalog,
      artistMbids,
      from: calendarDay(now - MAX_WINDOW_DAYS * DAY_MS),
      to: calendarDay(now + MAX_WINDOW_DAYS * DAY_MS),
    });
    yield* replaceReleases({ artistMbids, releases, checkedAt: new Date(now).toISOString() });
  }
  return { failures };
});

export const releaseRefreshLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const background = yield* BackgroundRuntime;
    const limiter = yield* MusicBrainzLimiter;
    const signal = yield* ReleaseRefreshSignal;
    const round = Effect.gen(function* () {
      const config = yield* integrationConfig();
      if (!musicbrainzEnabled(config)) return IDLE_WAIT;
      const { failures } = yield* refreshReleases({ config, throttle: limiter.throttle });
      return failures === 0 ? IDLE_WAIT : FAILURE_WAIT;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("releases.refresh_failed", cause).pipe(Effect.as(FAILURE_WAIT)),
      ),
    );
    yield* background.spawn(
      Effect.forever(Effect.flatMap(round, (wait) => signal.next.pipe(Effect.timeoutOption(wait)))),
    );
  }),
);
