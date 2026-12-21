import { Clock, Context, Effect, Layer, Option, Ref } from "effect";
import { SqlClient } from "effect/sql";
import type { SqlError } from "effect/sql/SqlError";
import { ServerConfig } from "../auth/server-config.ts";
import type { RowDecodeError } from "../db/decode.ts";
import { httpError, type HttpError } from "../http/problem.ts";
import * as library from "../repositories/recommendations.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { decryptSecret } from "../scrobble/crypto.ts";
import { MusicBrainzLimiter } from "../search/musicbrainz-limiter.ts";
import {
  collaborativeRecordings,
  listenBrainzAccount,
  similarRecordings,
  type SimilarRecording,
} from "./listenbrainz.ts";
import { recordingIdentity, type RecordingIdentity } from "./musicbrainz.ts";

const SEED_COUNT = 3;
const IDENTITY_LOOKUPS = 3;
const IDENTITY_CACHE_MS = 24 * 60 * 60 * 1000;
const IDENTITY_CACHE_CAPACITY = 500;
const RECENT_DAYS = 28;
const CF_COUNT_PER_TRACK = 4;
const CF_COUNT_MAX = 200;

export const RECOMMENDATION_LIMIT_MAX = 50;
export const RECOMMENDATION_LIMIT_DEFAULT = 30;

export type RecommendationBasis = "collaborative_filtering" | "similar_recording";

export interface RecommendationSeed {
  readonly trackId: string;
  readonly title: string;
}

export interface RecommendationItem {
  readonly id: string;
  readonly title: string;
  readonly artistNames: ReadonlyArray<string>;
  readonly coverId: string | null;
  readonly durationMs: number;
  readonly basis: RecommendationBasis;
  readonly seed: RecommendationSeed | null;
}

export type RecommendationReason = "no_signal" | "no_local_match" | "disabled";

export type Recommendations =
  | {
      readonly state: "ready";
      readonly sources: ReadonlyArray<RecommendationBasis>;
      readonly items: ReadonlyArray<RecommendationItem>;
    }
  | { readonly state: "empty"; readonly reason: RecommendationReason };

interface Candidate {
  readonly basis: RecommendationBasis;
  readonly recordingMbid: string | null;
  readonly identity: RecordingIdentity | null;
  readonly seed: RecommendationSeed | null;
}

interface SourceOutcome {
  readonly status: "answered" | "failed" | "skipped";
  readonly candidates: ReadonlyArray<Candidate>;
}

interface CachedIdentity {
  readonly identity: RecordingIdentity;
  readonly storedAt: number;
}

interface EngineShape {
  readonly list: (input: {
    readonly userId: string;
    readonly limit: number;
  }) => Effect.Effect<Recommendations, HttpError | RowDecodeError | SqlError, SqlClient.SqlClient>;
}

const empty = (reason: RecommendationReason): Recommendations => ({ state: "empty", reason });

const fromSimilar = (seed: library.SimilaritySeed, hit: SimilarRecording): Candidate => ({
  basis: "similar_recording",
  recordingMbid: hit.recordingMbid,
  identity: { title: hit.title, artistNames: [hit.artistName] },
  seed: { trackId: seed.trackId, title: seed.title },
});

const byBestScore = (left: { readonly score: number }, right: { readonly score: number }) =>
  right.score - left.score;

const distinct = <A>(values: ReadonlyArray<A>): ReadonlyArray<A> => [...new Set(values)];

const sourceSkipped = (): SourceOutcome => ({ status: "skipped", candidates: [] });

const sourceFailed = (): SourceOutcome => ({ status: "failed", candidates: [] });

export class RecommendationEngine extends Context.Service<RecommendationEngine, EngineShape>()(
  "sonar/recommendation/Engine",
) {
  static readonly layer = Layer.effect(
    RecommendationEngine,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const limiter = yield* MusicBrainzLimiter;
      const contact =
        config.musicbrainzContact.length > 0 ? ` ( ${config.musicbrainzContact} )` : "";
      const userAgent = `Sonar/${config.version}${contact}`;
      const identities = yield* Ref.make<ReadonlyMap<string, CachedIdentity>>(new Map());

      const remember = (input: {
        readonly mbid: string;
        readonly identity: RecordingIdentity;
        readonly now: number;
      }) =>
        Ref.update(identities, (current) => {
          const next = new Map(current);
          next.set(input.mbid, { identity: input.identity, storedAt: input.now });
          if (next.size <= IDENTITY_CACHE_CAPACITY) return next;
          const oldestFirst = [...next].sort((left, right) => left[1].storedAt - right[1].storedAt);
          return new Map(oldestFirst.slice(oldestFirst.length - IDENTITY_CACHE_CAPACITY));
        });

      const describe = (mbid: string) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const cached = (yield* Ref.get(identities)).get(mbid);
          if (cached !== undefined && now - cached.storedAt < IDENTITY_CACHE_MS) {
            return Option.some(cached.identity);
          }
          const result = yield* Effect.result(
            recordingIdentity({
              apiUrl: config.musicbrainzApiUrl,
              userAgent,
              throttle: limiter.throttle,
              recordingMbid: mbid,
            }),
          );
          if (result._tag === "Failure" || Option.isNone(result.success)) return Option.none();
          yield* remember({ mbid, identity: result.success.value, now });
          return result.success;
        });

      const accountName = (input: { readonly userId: string; readonly token: string }) =>
        Effect.gen(function* () {
          const result = yield* Effect.result(
            listenBrainzAccount({
              apiUrl: config.listenbrainzApiUrl,
              userAgent,
              token: input.token,
            }),
          );
          if (result._tag === "Failure") return yield* Effect.fail(result.failure);
          if (Option.isNone(result.success)) return Option.none<string>();
          const name = result.success.value;
          yield* scrobbles.writeSettings(input.userId, {
            lastfm: undefined,
            listenbrainz: undefined,
            listenbrainzTokenEnc: undefined,
            listenbrainzUsername: name,
            lastfmSessionEnc: undefined,
            lastfmUsername: undefined,
          });
          return Option.some(name);
        });

      const collect = Effect.fn("Recommendation.collect")(function* (input: {
        readonly userId: string;
        readonly limit: number;
        readonly token: string | null;
        readonly storedName: string | null;
      }) {
        const collaborative: SourceOutcome = yield* Effect.gen(function* () {
          if (input.token === null) return sourceSkipped();
          const named = yield* Effect.result(
            input.storedName === null
              ? accountName({ userId: input.userId, token: input.token })
              : Effect.succeed(Option.some(input.storedName)),
          );
          if (named._tag === "Failure") return sourceFailed();
          if (Option.isNone(named.success)) return sourceSkipped();
          const page = yield* Effect.result(
            collaborativeRecordings({
              apiUrl: config.listenbrainzApiUrl,
              userAgent,
              userName: named.success.value,
              count: Math.min(input.limit * CF_COUNT_PER_TRACK, CF_COUNT_MAX),
            }),
          );
          if (page._tag === "Failure") return sourceFailed();
          const answered: SourceOutcome = {
            status: "answered",
            candidates: [...page.success]
              .sort(
                (left, right) =>
                  byBestScore(left, right) || left.recordingMbid.localeCompare(right.recordingMbid),
              )
              .map((entry): Candidate => ({
                basis: "collaborative_filtering",
                recordingMbid: entry.recordingMbid,
                identity: null,
                seed: null,
              })),
          };
          return answered;
        });

        const seeds = yield* library.similaritySeeds({ userId: input.userId, limit: SEED_COUNT });
        const similar = yield* Effect.forEach(
          seeds,
          (seed) =>
            Effect.result(
              similarRecordings({
                labsUrl: config.listenbrainzLabsUrl,
                userAgent,
                recordingMbid: seed.recordingMbid,
              }),
            ).pipe(Effect.map((page) => ({ seed, page }))),
          { concurrency: 1 },
        );

        const candidates: Array<Candidate> = [...collaborative.candidates];
        const sources = new Set<RecommendationBasis>();
        let attempted = collaborative.status === "skipped" ? 0 : 1;
        let failed = collaborative.status === "failed" ? 1 : 0;
        if (collaborative.status === "answered") sources.add("collaborative_filtering");

        for (const entry of similar) {
          attempted += 1;
          if (entry.page._tag === "Failure") {
            failed += 1;
            continue;
          }
          sources.add("similar_recording");
          for (const hit of [...entry.page.success].sort(
            (left, right) =>
              byBestScore(left, right) || left.recordingMbid.localeCompare(right.recordingMbid),
          )) {
            candidates.push(fromSimilar(entry.seed, hit));
          }
        }

        return { candidates, answered: distinct([...sources]), attempted, failed };
      });

      const match = Effect.fn("Recommendation.match")(function* (input: {
        readonly userId: string;
        readonly candidates: ReadonlyArray<Candidate>;
      }) {
        const mbids = distinct(
          input.candidates.flatMap((candidate) =>
            candidate.recordingMbid === null ? [] : [candidate.recordingMbid],
          ),
        );
        const byMbid = yield* library.tracksByMbid(mbids);
        const unmatched = input.candidates.filter(
          (candidate) => candidate.recordingMbid === null || !byMbid.has(candidate.recordingMbid),
        );
        const unknown = unmatched
          .filter(
            (candidate): candidate is Candidate & { readonly recordingMbid: string } =>
              candidate.identity === null && candidate.recordingMbid !== null,
          )
          .slice(0, IDENTITY_LOOKUPS);
        const looked = yield* Effect.forEach(
          unknown,
          (candidate) =>
            describe(candidate.recordingMbid).pipe(
              Effect.map((identity) => ({ candidate, identity })),
            ),
          { concurrency: 1 },
        );

        const described = new Map<Candidate, RecordingIdentity>();
        for (const candidate of unmatched) {
          if (candidate.identity !== null) described.set(candidate, candidate.identity);
        }
        for (const entry of looked) {
          if (Option.isSome(entry.identity)) described.set(entry.candidate, entry.identity.value);
        }
        const pairs = [...described].flatMap(([, identity]) =>
          identity.artistNames.map((artist) => ({ title: identity.title, artist })),
        );
        const byIdentity = yield* library.tracksByIdentity(pairs);
        const recent = yield* library.recentTrackIds({
          userId: input.userId,
          from: new Date(
            (yield* Clock.currentTimeMillis) - RECENT_DAYS * 24 * 60 * 60 * 1000,
          ).toISOString(),
        });

        const resolved = new Map<Candidate, library.LocalTrack>();
        for (const candidate of input.candidates) {
          if (candidate.recordingMbid === null) continue;
          const track = byMbid.get(candidate.recordingMbid);
          if (track !== undefined) resolved.set(candidate, track);
        }
        for (const [candidate, identity] of described) {
          if (resolved.has(candidate)) continue;
          for (const artist of identity.artistNames) {
            const track = byIdentity.get(library.identityKey({ title: identity.title, artist }));
            if (track !== undefined) {
              resolved.set(candidate, track);
              break;
            }
          }
        }

        const items: Array<RecommendationItem> = [];
        const seen = new Set<string>();
        for (const candidate of input.candidates) {
          const track = resolved.get(candidate);
          if (track === undefined || seen.has(track.id) || recent.has(track.id)) continue;
          seen.add(track.id);
          items.push({
            id: track.id,
            title: track.title,
            artistNames: track.artistNames,
            coverId: track.coverId,
            durationMs: track.durationMs,
            basis: candidate.basis,
            seed: candidate.seed,
          });
        }
        return items;
      });

      const list = Effect.fn("Recommendation.list")(function* (input: {
        readonly userId: string;
        readonly limit: number;
      }) {
        if (config.recommendationsOffline) return empty("disabled");
        const settings = yield* scrobbles.readSettings(input.userId);
        const token =
          settings._tag === "Some" && settings.value.listenbrainzTokenEnc !== null
            ? decryptSecret(config.secret, settings.value.listenbrainzTokenEnc)
            : null;
        const storedName = settings._tag === "Some" ? settings.value.listenbrainzUsername : null;
        const collected = yield* collect({
          userId: input.userId,
          limit: input.limit,
          token,
          storedName,
        });
        if (collected.attempted > 0 && collected.failed >= collected.attempted) {
          return yield* Effect.fail(
            httpError({
              status: 503,
              code: "provider_unavailable",
              detail: "No recommendation source answered",
            }),
          );
        }
        if (collected.candidates.length === 0) return empty("no_signal");
        const items = yield* match({ userId: input.userId, candidates: collected.candidates });
        if (items.length > 0) {
          return {
            state: "ready",
            sources: collected.answered,
            items: items.slice(0, input.limit),
          } satisfies Recommendations;
        }
        return empty("no_local_match");
      });

      return { list };
    }),
  );
}
