import { Effect, Option, Schema } from "effect";
import type { MusicBrainzThrottle } from "../search/musicbrainz-limiter.ts";
import { getJson, type UpstreamError } from "./upstream.ts";

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const RecordingLookup = Schema.Struct({
  title: Schema.String,
  "artist-credit": Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        artist: Schema.Struct({ name: Schema.String }),
      }),
    ),
  ),
});

export interface RecordingIdentity {
  readonly title: string;
  readonly artistNames: ReadonlyArray<string>;
}

export const isRecordingMbid = (value: string): boolean => MBID.test(value);

/**
 * Describes a recording that ListenBrainz named only by identifier. MusicBrainz offers no
 * similarity data; this lookup exists so a recommendation can be matched to a local file.
 */
export const recordingIdentity = (input: {
  readonly apiUrl: string;
  readonly userAgent: string;
  readonly throttle: MusicBrainzThrottle["throttle"];
  readonly recordingMbid: string;
}): Effect.Effect<Option.Option<RecordingIdentity>, UpstreamError> => {
  if (!isRecordingMbid(input.recordingMbid)) return Effect.succeed(Option.none());
  return input
    .throttle(
      getJson({
        label: "MusicBrainz",
        url: `${input.apiUrl}/recording/${input.recordingMbid}?${new URLSearchParams({ inc: "artist-credits", fmt: "json" }).toString()}`,
        headers: { "user-agent": input.userAgent },
        schema: RecordingLookup,
      }),
    )
    .pipe(
      Effect.map((lookup) =>
        Option.map(lookup, (recording) => ({
          title: recording.title,
          artistNames: (recording["artist-credit"] ?? []).map(
            (credit) => credit.name ?? credit.artist.name,
          ),
        })),
      ),
    );
};
