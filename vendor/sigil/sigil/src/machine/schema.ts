import { Schema } from "effect"

/**
 * A machine's states and events: Schema tagged unions with a constructor per
 * variant. `State({ Idle: {}, Loading: { url: Schema.String } })` is a Schema
 * of the union (so the event log, the replay, WebMCP and server rendering
 * encode it) that also holds `Idle` (a value, its variant has no fields) and
 * `Loading({ url })` (a constructor).
 */

/** The value of the variant `K` with fields `F`. */
export type Variant<K extends string, F extends Schema.Struct.Fields> = {
  readonly _tag: K
} & Schema.Struct.Type<F>

/** The union of the variants of a definition. */
export type VariantsOf<D extends Record<string, Schema.Struct.Fields>> = {
  [K in keyof D & string]: Variant<K, D[K]>
}[keyof D & string]

/** A variant with no fields is a value; one with fields a constructor. Each can copy a value of its variant. */
export type Constructors<D extends Record<string, Schema.Struct.Fields>> = {
  readonly [K in keyof D & string]: string & keyof D[K] extends never
    ? Variant<K, D[K]> & {
        /** The variant itself (it has no fields to copy). */
        readonly with: (source: object) => Variant<K, D[K]>
      }
    : ((fields: Schema.Struct.Type<D[K]>) => Variant<K, D[K]>) & {
        readonly _tag: K
        /** The fields of `source` this variant has, overridden by `partial`. */
        readonly with: (
          source: object,
          partial?: Partial<Schema.Struct.Type<D[K]>>,
        ) => Variant<K, D[K]>
      }
}

/** A Schema of the union of `D`'s variants, with each variant's Schema and constructor. */
export type Variants<D extends Record<string, Schema.Struct.Fields>> =
  Schema.Codec<VariantsOf<D>, unknown> & {
    readonly variants: {
      readonly [K in keyof D & string]: Schema.TaggedStruct<K, D[K]>
    }
  } & Constructors<D>

const variants = <const D extends Record<string, Schema.Struct.Fields>>(
  definition: D,
): Variants<D> => {
  const schemas: Record<string, Schema.Top> = {}
  const constructors: Record<string, unknown> = {}
  for (const tag of Object.keys(definition)) {
    const fields = definition[tag]!
    schemas[tag] = Schema.TaggedStruct(tag, fields)
    const names = Object.keys(fields)
    if (names.length === 0) {
      const value = { _tag: tag }
      constructors[tag] = { _tag: tag, with: () => value }
      continue
    }
    const make = (values: object) => ({ ...values, _tag: tag })
    make._tag = tag
    make.with = (source: Record<string, unknown>, partial?: object) => {
      const copy: Record<string, unknown> = { _tag: tag }
      for (const name of names) if (name in source) copy[name] = source[name]
      return partial === undefined ? copy : { ...copy, ...partial, _tag: tag }
    }
    constructors[tag] = make
  }
  const members = Object.values(schemas)
  if (members.length === 0)
    throw new TypeError("State / Event: give at least one variant")
  const union =
    members.length === 1 ? members[0]! : Schema.Union(members as never)
  // The union Schema itself, with the variants and constructors on top: Schema reads it as the union.
  return Object.assign(Object.create(union) as object, {
    variants: schemas,
    ...constructors,
  }) as Variants<D>
}

/**
 * A machine's states. Data lives in the state that has it.
 *
 * ```ts
 * const DialogState = State({ Closed: {}, Open: { by: Schema.String } })
 * DialogState.Closed            // a value
 * DialogState.Open({ by: "me" }) // a constructor
 * type DialogState = typeof DialogState.Type
 * ```
 */
export const State = variants

/** A machine's events, written like its states: `Event({ Open: {}, Typed: { name: Schema.String } })`. */
export const Event = variants
