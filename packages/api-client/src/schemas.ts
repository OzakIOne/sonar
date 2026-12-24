import { Schema } from "effect";
import {
  AcquisitionAccepted,
  AcquisitionDuplicate,
  Annotation,
  RoomQueueMutation,
  TrackLyrics,
} from "./generated.ts";

export * from "./generated.ts";

export const AcquisitionCreateResponse = Schema.Union([AcquisitionAccepted, AcquisitionDuplicate]);
export const AnnotationTargetType = Annotation.fields.targetType;
export const LyricsSource = TrackLyrics.fields.source;
export const RoomQueueEdit = RoomQueueMutation.fields.edit;
export const ProblemSnippet = Schema.Struct({
  code: Schema.String,
  detail: Schema.optionalKey(Schema.String),
});
export const CsrfEnvelope = Schema.Struct({ csrfToken: Schema.String });
