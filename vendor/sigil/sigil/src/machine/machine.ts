import { Context } from "effect"

/**
 * The renderer side of state machines (definition.ts holds the machines
 * themselves): stable element ids, an anatomy, and a renderer-neutral handle
 * around a running actor.
 */

export interface Tagged {
  readonly _tag: string
}

/**
 * Stable ids for one actor's parts. `connect` puts them on parts and uses
 * them to point one part at another (`controls`, `labelledBy`); machine work
 * names elements by them to the host's `HostEffects` (focus, outside
 * presses), so the machine never touches a platform.
 */
export class Elements extends Context.Service<
  Elements,
  { readonly id: (part: string) => string }
>()("sigil/machine/Elements") {}

let instances = 0

/** @internal The base of a new actor's element ids: `base`, or a unique `<name>-<n>`. */
export const reserveElements = (name: string, base?: string): string =>
  base ?? `${name}-${++instances}`

/** Elements for a new actor; `base` defaults to `<name>-<n>`. */
export const makeElements = (
  name: string,
  base: string = reserveElements(name),
): Elements["Service"] => Elements.of({ id: (part) => `${base}:${part}` })

/**
 * What `connect` functions read: the renderer-neutral face of a running
 * actor. Each renderer makes `state()` reactive its own way (a signal in
 * sigil, a `useSyncExternalStore` snapshot in React, the Model in effect/ui),
 * so one `connect` serves every renderer.
 */
export interface Handle<S extends Tagged, E extends Tagged> {
  readonly state: () => S
  /** One sender per event: `send.Open()`, `send.Typed({ name })`. */
  readonly send: Senders<E>
  /** Whether the state is `tag`. */
  readonly matches: (tag: S["_tag"]) => boolean
  readonly elements: Elements["Service"]
}

/** An event's fields: its string keys but `_tag`. */
export type EventFields<X> = {
  readonly [
    P in keyof X as P extends "_tag" | `~${string}`
      ? never
      : P extends string
        ? P
        : never
  ]: X[P]
}

/**
 * The senders of events `E`, one per tag. Tags starting with `$` are a
 * machine's own (a value machine's work) and are not sent from outside.
 */
export type Senders<E extends Tagged> = {
  readonly [
    K in E["_tag"] as K extends `$${string}` ? never : K
  ]: keyof EventFields<Extract<E, { readonly _tag: K }>> extends never
    ? () => void
    : (fields: EventFields<Extract<E, { readonly _tag: K }>>) => void
}

/**
 * Builds the senders of a machine's events from its event Schema: each
 * makes the event with the Schema's constructor and gives it to `send`.
 */
export const makeSenders = <E extends Tagged>(
  events: { readonly variants: object },
  send: (event: E) => void,
): Senders<E> => {
  const constructors = events as unknown as Record<string, unknown>
  return Object.fromEntries(
    Object.keys(events.variants)
      .filter((tag) => !tag.startsWith("$"))
      .map((tag) => {
        const make = constructors[tag]
        return [
          tag,
          typeof make === "function"
            ? (fields?: object) =>
                send((make as (f: object) => E)(fields ?? {}))
            : () => send(make as E),
        ]
      }),
  ) as Senders<E>
}

/** Anatomy: the named parts of a component, the `component` and `part` of each part's binding. */
export const anatomy = <const Parts extends ReadonlyArray<string>>(
  name: string,
  parts: Parts,
) =>
  Object.fromEntries(
    parts.map((part) => [part, { component: name, part }]),
  ) as {
    readonly [K in Parts[number]]: {
      readonly component: string
      readonly part: K
    }
  }
