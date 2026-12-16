import { Schema } from "effect"

/**
 * What a streamed page (`renderDocument`) sends the browser for a deferred
 * field after its first HTML, shared by the server and `start`.
 */

/** A deferred field's result as it is sent: its value encoded with its Schema, or its encoded cause. */
export type Settled =
  | { readonly id: string; readonly key: string; readonly value: unknown }
  | { readonly id: string; readonly key: string; readonly cause: unknown }

/** How a failed deferred field's cause is sent: errors and defects as JSON (no stack). */
export const CauseJson = Schema.toCodecJson(
  Schema.Cause(
    Schema.Defect({ excludeCause: true }),
    Schema.Defect({ excludeCause: true }),
  ),
)
