import { Effect, Option, Schema } from "effect";
import { getJson, type UpstreamError } from "./upstream.ts";

/**
 * Fixed similarity model. ListenBrainz Labs rejects a call without one, and its list of
 * model names is not an API: a server pinned to a working model does not break the day a
 * newer model becomes the default.
 */
export const SIMILARITY_ALGORITHM =
  "session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30";

const TokenStatus = Schema.Struct({
  valid: Schema.Boolean,
  user_name: Schema.optionalKey(Schema.String),
});

const RecommendationPayload = Schema.Struct({
  payload: Schema.Struct({
    mbids: Schema.Array(Schema.Struct({ recording_mbid: Schema.String, score: Schema.Number })),
  }),
});

const SimilarRecordingPage = Schema.Array(
  Schema.Struct({
    recording_mbid: Schema.String,
    recording_name: Schema.String,
    artist_credit_name: Schema.String,
    score: Schema.Number,
  }),
);

export interface RecordingRecommendation {
  readonly recordingMbid: string;
  readonly score: number;
}

export interface SimilarRecording {
  readonly recordingMbid: string;
  readonly title: string;
  readonly artistName: string;
  readonly score: number;
}

export const listenBrainzAccount = (input: {
  readonly apiUrl: string;
  readonly userAgent: string;
  readonly token: string;
}): Effect.Effect<Option.Option<string>, UpstreamError> =>
  getJson({
    label: "ListenBrainz",
    url: `${input.apiUrl}/1/validate-token`,
    headers: { "user-agent": input.userAgent, authorization: `Token ${input.token}` },
    schema: TokenStatus,
  }).pipe(
    Effect.map((status) =>
      Option.flatMap(status, (value) =>
        value.valid && value.user_name !== undefined && value.user_name.length > 0
          ? Option.some(value.user_name)
          : Option.none(),
      ),
    ),
  );

export const collaborativeRecordings = (input: {
  readonly apiUrl: string;
  readonly userAgent: string;
  readonly userName: string;
  readonly count: number;
}): Effect.Effect<ReadonlyArray<RecordingRecommendation>, UpstreamError> =>
  getJson({
    label: "ListenBrainz",
    url: `${input.apiUrl}/1/cf/recommendation/user/${encodeURIComponent(input.userName)}/recording?${new URLSearchParams(
      { count: String(input.count) },
    ).toString()}`,
    headers: { "user-agent": input.userAgent },
    schema: RecommendationPayload,
  }).pipe(
    Effect.map((page) =>
      Option.match(page, {
        onNone: (): ReadonlyArray<RecordingRecommendation> => [],
        onSome: (value) =>
          value.payload.mbids.map((entry) => ({
            recordingMbid: entry.recording_mbid,
            score: entry.score,
          })),
      }),
    ),
  );

export const similarRecordings = (input: {
  readonly labsUrl: string;
  readonly userAgent: string;
  readonly recordingMbid: string;
}): Effect.Effect<ReadonlyArray<SimilarRecording>, UpstreamError> =>
  getJson({
    label: "ListenBrainz Labs",
    url: `${input.labsUrl}/similar-recordings/json?${new URLSearchParams({
      recording_mbids: input.recordingMbid,
      algorithm: SIMILARITY_ALGORITHM,
    }).toString()}`,
    headers: { "user-agent": input.userAgent },
    schema: SimilarRecordingPage,
  }).pipe(
    Effect.map((page) =>
      Option.match(page, {
        onNone: (): ReadonlyArray<SimilarRecording> => [],
        onSome: (hits) =>
          hits.map((hit) => ({
            recordingMbid: hit.recording_mbid,
            title: hit.recording_name,
            artistName: hit.artist_credit_name,
            score: hit.score,
          })),
      }),
    ),
  );
