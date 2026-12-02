import type { Track } from "@sonar/api-client";
import * as Schema from "effect/Schema";

export const CompactTrackSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  albumId: Schema.String,
  albumTitle: Schema.String,
  coverId: Schema.NullOr(Schema.String),
  artists: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  durationMs: Schema.Number,
});

type CompactTrack = typeof CompactTrackSchema.Type;

export const compactTrack = (track: Track): CompactTrack => ({
  id: track.id,
  title: track.title,
  albumId: track.albumId,
  albumTitle: track.albumTitle,
  coverId: track.coverId,
  artists: track.artists.map((artist) => ({ id: artist.id, name: artist.name })),
  durationMs: track.durationMs,
});

export const expandTrack = (compact: CompactTrack): Track => ({
  id: compact.id,
  title: compact.title,
  albumId: compact.albumId,
  albumTitle: compact.albumTitle,
  coverId: compact.coverId,
  artists: compact.artists.map((artist) => ({ id: artist.id, name: artist.name })),
  trackNo: null,
  discNo: null,
  durationMs: compact.durationMs,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 0,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
  version: null,
});
