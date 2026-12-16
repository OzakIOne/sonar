import { Option, Schema } from "effect"
import type { Json } from "../instrumentation/instrumentation.ts"
import { redact } from "./redact.ts"

/** A machine as the log and the replay read it. */
export interface Schemas {
  readonly stateSchema: unknown
  readonly eventSchema: unknown
}

/** A machine's JSON codecs, made once per machine. */
export interface Codecs {
  readonly encodeState: (input: unknown) => Option.Option<unknown>
  readonly decode: (state: Json) => Option.Option<unknown>
  readonly encodeEvent: (input: unknown) => Option.Option<unknown>
}

const json = (schema: unknown) =>
  Schema.toCodecJson(schema as Schema.Codec<unknown, unknown>)

const codecs = new WeakMap<object, Codecs>()

export const codecsOf = (machine: Schemas): Codecs => {
  let known = codecs.get(machine.stateSchema as object)
  if (known === undefined) {
    const state = json(machine.stateSchema)
    known = {
      encodeState: Schema.encodeUnknownOption(state),
      decode: Schema.decodeUnknownOption(state) as (
        state: Json,
      ) => Option.Option<unknown>,
      encodeEvent: Schema.encodeUnknownOption(json(machine.eventSchema)),
    }
    codecs.set(machine.stateSchema as object, known)
  }
  return known
}

/** `value` encoded, its `Redacted` fields as `"<redacted>"`. */
export const encoded = (
  encode: (input: unknown) => Option.Option<unknown>,
  value: unknown,
) => Option.getOrNull(encode(redact(value))) as Json
