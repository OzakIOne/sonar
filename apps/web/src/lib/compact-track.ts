import * as Schema from "effect/Schema";

export const CompactTrackSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  albumId: Schema.String,
  albumTitle: Schema.String,
  coverId: Schema.NullOr(Schema.String),
  artists: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  durationMs: Schema.Number,
  loudnessLufs: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  loudnessPeakDb: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});

export type CompactTrack = typeof CompactTrackSchema.Type;
export type PlayableTrack = CompactTrack;

export const compactTrack = (track: PlayableTrack): CompactTrack => ({
  id: track.id,
  title: track.title,
  albumId: track.albumId,
  albumTitle: track.albumTitle,
  coverId: track.coverId,
  artists: track.artists.map((artist) => ({ id: artist.id, name: artist.name })),
  durationMs: track.durationMs,
  ...(track.loudnessLufs === undefined ? {} : { loudnessLufs: track.loudnessLufs }),
  ...(track.loudnessPeakDb === undefined ? {} : { loudnessPeakDb: track.loudnessPeakDb }),
});
