import { Schema } from "effect"
import { Entry } from "../log/entry.ts"

/** What `Devtools.layerClient` posts: new entries of one page. */
export const Batch = Schema.Struct({
  page: Schema.String,
  href: Schema.optionalKey(Schema.String),
  entries: Schema.Array(Entry),
})
export type Batch = typeof Batch.Type

/**
 * What the devtools ask a page to show: the app as it was right after entry
 * `seq`, or (`seq` left out) the live app again.
 */
export const Travel = Schema.Struct({ seq: Schema.optionalKey(Schema.Number) })
export type Travel = typeof Travel.Type

/** What the devtools answer a batch with: the travel requests for that page, oldest first. */
export const BatchReply = Schema.Struct({ travel: Schema.Array(Travel) })
export type BatchReply = typeof BatchReply.Type
