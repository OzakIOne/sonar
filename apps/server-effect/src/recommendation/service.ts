import { Clock, Context, Effect, Layer, Option, Ref } from "effect";
import { SqlClient } from "effect/sql";
import type { SqlError } from "effect/sql/SqlError";
import { withStoredIntegrations } from "../auth/integration-settings.ts";
import { outboundUserAgent, ServerConfig, type ServerConfigShape } from "../auth/server-config.ts";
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
const IDENTITY_DEADLINE_MS = 15_000;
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

interface ListenBrainzLink {
  readonly token: string;
  readonly tokenEnc: string;
  readonly storedName: string | null;
  readonly sharesListens: boolean;
}

interface CachedIdentity {
  readonly identity: Option.Option<RecordingIdentity>;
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
      const identities = yield* Ref.make<ReadonlyMap<string, CachedIdentity>>(new Map());
      const rejectedTokens = yield* Ref.make<ReadonlySet<string>>(new Set());

      const remember = (input: {
        readonly mbid: string;
        readonly identity: Option.Option<RecordingIdentity>;
        readonly now: number;
      }) =>
        Ref.update(identities, (current) => {
          const next = new Map(current);
          next.set(input.mbid, { identity: input.identity, storedAt: input.now });
          if (next.size <= IDENTITY_CACHE_CAPACITY) return next;
          const oldestFirst = [...next].sort((left, right) => left[1].storedAt - right[1].storedAt);
          return new Map(oldestFirst.slice(oldestFirst.length - IDENTITY_CACHE_CAPACITY));
        });

      const describe = Effect.fn("Recommendation.describe")(function* (input: {
        readonly mbids: ReadonlyArray<string>;
        readonly deadline: number;
        readonly effective: ServerConfigShape;
      }) {
        const userAgent = outboundUserAgent(input.effective);
        const cache = yield* Ref.get(identities);
        const now = yield* Clock.currentTimeMillis;
        const fresh = (mbid: string) => {
          const cached = cache.get(mbid);
          return cached !== undefined && now - cached.storedAt < IDENTITY_CACHE_MS
            ? cached
            : undefined;
        };
        const described = new Map<string, RecordingIdentity>();
        for (const mbid of input.mbids) {
          const identity = fresh(mbid)?.identity;
          if (identity !== undefined && Option.isSome(identity))
            described.set(mbid, identity.value);
        }
        const lookups = yield* Effect.forEach(
          input.mbids.filter((mbid) => fresh(mbid) === undefined).slice(0, IDENTITY_LOOKUPS),
          (mbid) =>
            Effect.gen(function* () {
              const startedAt = yield* Clock.currentTimeMillis;
              if (startedAt >= input.deadline) return Option.none();
              const result = yield* Effect.result(
                recordingIdentity({
                  apiUrl: input.effective.musicbrainzApiUrl,
                  userAgent,
                  throttle: limiter.throttle,
                  recordingMbid: mbid,
                }),
              );
              if (result._tag === "Failure") return Option.none();
              yield* remember({ mbid, identity: result.success, now: startedAt });
              return Option.map(result.success, (identity) => ({ mbid, identity }));
            }),
          { concurrency: 1 },
        );
        for (const lookup of lookups) {
          if (Option.isSome(lookup)) described.set(lookup.value.mbid, lookup.value.identity);
        }
        return described;
      });

      const accountName = (input: {
        readonly userId: string;
        readonly link: ListenBrainzLink;
        readonly effective: ServerConfigShape;
      }) =>
        Effect.gen(function* () {
          if (input.link.storedName !== null) return Option.some(input.link.storedName);
          if ((yield* Ref.get(rejectedTokens)).has(input.link.tokenEnc)) return Option.none();
          const name = yield* listenBrainzAccount({
            apiUrl: input.effective.listenbrainzApiUrl,
            userAgent: outboundUserAgent(input.effective),
            token: input.link.token,
          });
          if (Option.isNone(name)) {
            yield* Ref.update(rejectedTokens, (current) =>
              new Set(current).add(input.link.tokenEnc),
            );
            return name;
          }
          yield* scrobbles.rememberListenbrainzUsername({
            userId: input.userId,
            tokenEnc: input.link.tokenEnc,
            username: name.value,
          });
          return name;
        });

      const collect = Effect.fn("Recommendation.collect")(function* (input: {
        readonly userId: string;
        readonly limit: number;
        readonly link: ListenBrainzLink | null;
        readonly effective: ServerConfigShape;
      }) {
        const { link, effective } = input;
        const userAgent = outboundUserAgent(effective);
        const collaborativeSource = Effect.gen(function* () {
          if (link === null) return sourceSkipped();
          const named = yield* Effect.result(
            accountName({ userId: input.userId, link, effective }),
          );
          if (named._tag === "Failure") return sourceFailed();
          if (Option.isNone(named.success)) return sourceSkipped();
          const page = yield* Effect.result(
            collaborativeRecordings({
              apiUrl: effective.listenbrainzApiUrl,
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

        const seeds =
          link?.sharesListens === true
            ? yield* library.similaritySeeds({ userId: input.userId, limit: SEED_COUNT })
            : [];
        const similarSource = Effect.forEach(
          seeds,
          (seed) =>
            Effect.result(
              similarRecordings({
                labsUrl: effective.listenbrainzLabsUrl,
                userAgent,
                recordingMbid: seed.recordingMbid,
              }),
            ).pipe(Effect.map((page) => ({ seed, page }))),
          { concurrency: SEED_COUNT },
        );
        const [collaborative, similar] = yield* Effect.all([collaborativeSource, similarSource], {
          concurrency: "unbounded",
        });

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

        return { candidates, answered: [...sources], attempted, failed };
      });

      const match = Effect.fn("Recommendation.match")(function* (input: {
        readonly userId: string;
        readonly candidates: ReadonlyArray<Candidate>;
        readonly startedAt: number;
        readonly effective: ServerConfigShape;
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
        const identities = yield* describe({
          mbids: distinct(
            unmatched.flatMap((candidate) =>
              candidate.identity === null && candidate.recordingMbid !== null
                ? [candidate.recordingMbid]
                : [],
            ),
          ),
          deadline: input.startedAt + IDENTITY_DEADLINE_MS,
          effective: input.effective,
        });

        const described = new Map<Candidate, RecordingIdentity>();
        for (const candidate of unmatched) {
          const identity =
            candidate.identity ??
            (candidate.recordingMbid === null
              ? undefined
              : identities.get(candidate.recordingMbid));
          if (identity !== undefined) described.set(candidate, identity);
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

        const disliked = yield* library.dislikedTrackIds(input.userId);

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
          if (track === undefined || seen.has(track.id)) continue;
          if (recent.has(track.id) || disliked.has(track.id)) continue;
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
        const effective = yield* withStoredIntegrations(config);
        if (effective.recommendationsOffline) return empty("disabled");
        const startedAt = yield* Clock.currentTimeMillis;
        const settings = yield* scrobbles.readSettings(input.userId);
        const tokenEnc = settings._tag === "Some" ? settings.value.listenbrainzTokenEnc : null;
        const token = tokenEnc === null ? null : decryptSecret(effective.secret, tokenEnc);
        const link =
          settings._tag === "Some" && tokenEnc !== null && token !== null
            ? {
                token,
                tokenEnc,
                storedName: settings.value.listenbrainzUsername,
                sharesListens: settings.value.listenbrainzEnabled,
              }
            : null;
        const collected = yield* collect({
          userId: input.userId,
          limit: input.limit,
          link,
          effective,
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
        const items = yield* match({
          userId: input.userId,
          candidates: collected.candidates,
          startedAt,
          effective,
        });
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
