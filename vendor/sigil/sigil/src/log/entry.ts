import { Schema } from "effect"

/** The kinds of entries, as a Schema. */
export const Kind = Schema.Literals([
  "navigate",
  "loader",
  "reload",
  "invalidate",
  "actor",
  "transition",
  "diagnostic",
  "port",
])
export type Kind = typeof Kind.Type

/** One event log entry, as a page sends it to the devtools. */
export const Entry = Schema.Struct({
  seq: Schema.Number,
  at: Schema.Number,
  kind: Kind,
  name: Schema.String,
  detail: Schema.Json,
  traceId: Schema.optionalKey(Schema.String),
  spanId: Schema.optionalKey(Schema.String),
})
export type Entry = typeof Entry.Type
