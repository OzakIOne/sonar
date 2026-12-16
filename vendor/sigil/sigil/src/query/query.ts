import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Online } from "../online/online.ts"
import type { ReactivityKey } from "../router/route.ts"
import {
  type Accessor,
  computed,
  onCleanup,
  type Signal,
  signal,
  untrack,
  watch,
} from "../signal/core.ts"
import { watchBusy } from "../instrumentation/instrumentation.ts"

/**
 * A query: a named lookup whose results are cached by argument in the
 * `QueryClient` and shared by everything that reads it, loaders
 * (`query.get(arg)`) and component bodies (`yield* query.use(arg)`). Its
 * reactivity keys mark a result stale when one is invalidated; a result a
 * component shows reloads at once, in place, the others on their next read.
 * Concurrent reads of the same argument share one lookup. Shown results
 * look up again when the tab comes back (if stale) and when the network
 * comes back (always: invalidations may have been missed).
 *
 * A lookup belongs to its readers: the components that `use` the argument
 * and the loaders that wait on `get`. When the last one leaves while it is
 * on its way, it is interrupted (and with it the request it made); a
 * settled result stays cached until `gcTime`.
 */

export interface QueryOptions<Arg, A, E, R> {
  /** Unique among the app's queries: part of each result's cache key. */
  readonly name: string
  /**
   * The argument's Schema. Results are cached by its JSON encoding, so equal
   * arguments share an entry whatever their shape (an `Option`, a `Date`, a
   * class) and different ones never do.
   */
  readonly arg: Schema.Codec<Arg, unknown>
  readonly lookup: (arg: Arg) => Effect.Effect<A, E, R>
  /** Retries a failed lookup, as `Effect.retry` does; a lookup that still fails is a `Failure`. */
  readonly retry?: Schedule.Schedule<unknown, NoInfer<E>>
  /** The reactivity keys a result depends on. */
  readonly keys?: (arg: Arg) => ReadonlyArray<ReactivityKey>
  /** How long a result is fresh; a stale one is looked up again when read. Default 0. */
  readonly staleTime?: number
  /** How long an unused result is kept. Default 5 minutes. */
  readonly gcTime?: number
}

export interface Query<Arg, A, E, R> {
  readonly name: string
  readonly options: QueryOptions<Arg, A, E, R>
  /** The result for `arg`: cached if fresh, else looked up (once for concurrent reads). For loaders. */
  readonly get: (arg: Arg) => Effect.Effect<A, E, R | QueryClient>
  /**
   * The result for `arg()` as an `AsyncResult`, for the lifetime of the
   * current component: yield it in a component body. It follows `arg` and
   * reloads in place when a key of the shown result is invalidated.
   */
  readonly use: (
    arg: Accessor<Arg>,
  ) => Effect.Effect<
    Accessor<AsyncResult.AsyncResult<A, E>>,
    never,
    R | QueryClient | Scope.Scope
  >
  readonly keys: (arg: Arg) => ReadonlyArray<ReactivityKey>
}

// eslint-disable-next-line typescript/no-explicit-any -- variance: the client caches queries of every type
type AnyQuery = Query<any, any, any, any>

interface Entry {
  readonly query: AnyQuery
  readonly result: Signal<AsyncResult.AsyncResult<unknown, unknown>>
  /** The last result a lookup settled on: what `result` falls back to. */
  settled: AsyncResult.AsyncResult<unknown, unknown>
  updatedAt: number
  stale: boolean
  /** Invalidated while a lookup was on its way: that lookup's answer is dropped and it runs again. */
  outdated: boolean
  users: number
  /** Loaders (`get`) waiting on the lookup in flight. */
  waiting: number
  load: Effect.Effect<unknown, unknown> | undefined
  inflight: Fiber.Fiber<unknown, unknown> | undefined
  gc: Fiber.Fiber<void> | undefined
  readonly cancel: () => void
}

interface Subscription {
  readonly result: Accessor<AsyncResult.AsyncResult<unknown, unknown>>
  readonly release: () => void
}

export class QueryClient extends Context.Service<
  QueryClient,
  {
    readonly fetch: <Arg, A, E, R>(
      query: Query<Arg, A, E, R>,
      arg: Arg,
    ) => Effect.Effect<A, E, R>
    /** How many results are cached. */
    readonly size: () => number
  }
>()("sigil/query/QueryClient") {
  /** The cache of every query, invalidated through the app's `Reactivity`. */
  static readonly layer: Layer.Layer<
    QueryClient,
    never,
    Reactivity.Reactivity
  > = Layer.effect(
    QueryClient,
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity
      const scope = yield* Scope.Scope
      const clock = yield* Clock.Clock
      const entries = new Map<string, Entry>()
      const runFork = Effect.runForkWith(yield* Effect.context<never>())
      const run = <A, E>(effect: Effect.Effect<A, E>) =>
        Fiber.runIn(runFork(effect), scope)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const entry of entries.values()) entry.cancel()
          entries.clear()
        }),
      )
      // A scene waits for the lookups in flight.
      yield* watchBusy(() => {
        const looking = Array.from(entries.keys()).filter(
          (id) => entries.get(id)!.inflight !== undefined,
        )
        return looking.length === 0
          ? undefined
          : { what: `query lookup ${looking.join(", ")}` }
      })

      const cacheKey = (query: AnyQuery, arg: unknown) =>
        `${query.name}|${JSON.stringify(
          Schema.encodeSync(Schema.toCodecJson(query.options.arg))(arg),
        )}`

      /** The lookup of `arg` with the query's retry, run with `services`. */
      const loadOf = (
        query: AnyQuery,
        arg: unknown,
        services: Context.Context<never>,
      ): Effect.Effect<unknown, unknown> => {
        const lookup = query.options.lookup(arg) as Effect.Effect<
          unknown,
          unknown
        >
        return Effect.provide(
          query.options.retry === undefined
            ? lookup
            : Effect.retry(lookup, query.options.retry),
          services,
        )
      }

      /**
       * Interrupts the lookup in flight once nobody reads `entry`: no
       * component shows it and no loader waits on it. It is detached first, so
       * a reader that comes back while it stops starts a new one.
       */
      const abandon = (entry: Entry) => {
        const fiber = entry.inflight
        if (fiber === undefined || entry.users > 0 || entry.waiting > 0) return
        entry.inflight = undefined
        entry.outdated = false
        entry.stale = true
        entry.result.set(entry.settled)
        abandoned.add(fiber)
        fiber.interruptUnsafe()
      }

      /** Marks `entry` stale; a shown one looks up again, a lookup on its way is dropped. */
      const invalidate = (entry: Entry) => {
        entry.stale = true
        if (entry.inflight !== undefined) entry.outdated = true
        else if (entry.users > 0) start(entry)
      }

      // Back online: invalidations may have been missed, every shown result looks up again.
      yield* Effect.forkScoped(
        Stream.runForEach((yield* Online).reconnects, () =>
          Effect.sync(() => {
            for (const entry of entries.values()) invalidate(entry)
          }),
        ),
      )
      if (typeof document !== "undefined") {
        // Back to the tab: shown results that went stale meanwhile look up again.
        const onVisible = () => {
          if (document.visibilityState !== "visible") return
          for (const entry of entries.values())
            if (entry.users > 0 && !fresh(entry, entry.query)) invalidate(entry)
        }
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            document.addEventListener("visibilitychange", onVisible),
          ),
          () =>
            Effect.sync(() =>
              document.removeEventListener("visibilitychange", onVisible),
            ),
        )
      }

      const entryOf = (query: AnyQuery, arg: unknown): Entry => {
        const id = cacheKey(query, arg)
        const existing = entries.get(id)
        if (existing !== undefined) return existing
        const entry: Entry = {
          query,
          result: signal<AsyncResult.AsyncResult<unknown, unknown>>(
            AsyncResult.initial(),
          ),
          settled: AsyncResult.initial(),
          updatedAt: 0,
          stale: true,
          outdated: false,
          users: 0,
          waiting: 0,
          load: undefined,
          inflight: undefined,
          gc: undefined,
          cancel: reactivity.registerUnsafe(query.keys(arg), () =>
            invalidate(entry),
          ),
        }
        entries.set(id, entry)
        collectLater(id, entry, query.options.gcTime ?? 5 * 60_000)
        return entry
      }

      /** Drops `entry` after `gcTime` unless a component reads it again. */
      const collectLater = (id: string, entry: Entry, gcTime: number) => {
        entry.gc?.interruptUnsafe()
        entry.gc = run(
          Effect.sleep(gcTime).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (entry.users > 0 || entry.inflight !== undefined) return
                entry.cancel()
                entries.delete(id)
              }),
            ),
          ),
        )
      }

      const fresh = (entry: Entry, query: AnyQuery) =>
        !entry.stale &&
        AsyncResult.isSuccess(entry.result.peek()) &&
        clock.currentTimeMillisUnsafe() - entry.updatedAt <
          (query.options.staleTime ?? 0)

      /** Lookups whose answer was dropped because their entry was invalidated meanwhile. */
      const dropped = new WeakSet<Fiber.Fiber<unknown, unknown>>()
      /** Lookups interrupted because nobody read their entry any more. */
      const abandoned = new WeakSet<Fiber.Fiber<unknown, unknown>>()

      /**
       * Looks `entry` up, or returns the lookup in flight. A lookup invalidated
       * while on its way is dropped: a shown entry looks up again at once, and
       * no answer older than the invalidation is ever shown.
       */
      const start = (entry: Entry): Fiber.Fiber<unknown, unknown> => {
        if (entry.inflight !== undefined) return entry.inflight
        const load = entry.load!
        entry.stale = false
        entry.outdated = false
        const previous = entry.settled
        entry.result.set(AsyncResult.waitingFrom(Option.some(previous)))
        const fiber = run(load)
        entry.inflight = fiber
        fiber.addObserver((exit) => {
          if (abandoned.has(fiber)) return
          if (entry.inflight === fiber) entry.inflight = undefined
          if (entry.outdated) {
            dropped.add(fiber)
            entry.outdated = false
            entry.stale = true
            if (entry.users > 0) start(entry)
            else entry.result.set(previous)
            return
          }
          if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
            entry.stale = true
            entry.result.set(previous)
            return
          }
          entry.updatedAt = clock.currentTimeMillisUnsafe()
          entry.settled = AsyncResult.fromExitWithPrevious(
            exit,
            Option.some(previous),
          )
          entry.result.set(entry.settled)
        })
        return fiber
      }

      /** Reads `arg` for a component until `release`; `services` run its lookups. */
      const subscribe = (
        query: AnyQuery,
        arg: unknown,
        services: Context.Context<never>,
      ): Subscription => {
        const entry = entryOf(query, arg)
        entry.users++
        entry.gc?.interruptUnsafe()
        entry.load = loadOf(query, arg, services)
        if (!fresh(entry, query)) start(entry)
        let released = false
        return {
          result: entry.result,
          release: () => {
            if (released) return
            released = true
            entry.users--
            abandon(entry)
            if (entry.users === 0)
              collectLater(
                cacheKey(query, arg),
                entry,
                query.options.gcTime ?? 5 * 60_000,
              )
          },
        }
      }

      const client = QueryClient.of({
        fetch: <Arg, A, E, R>(query: Query<Arg, A, E, R>, arg: Arg) =>
          Effect.gen(function* () {
            const services = yield* Effect.context<R>()
            const entry = entryOf(query, arg)
            entry.load = loadOf(query, arg, services as Context.Context<never>)
            const current = entry.result.peek()
            if (fresh(entry, query) && AsyncResult.isSuccess(current))
              return current.value as A
            // An invalidated lookup is dropped: wait for the one that replaces it.
            // While waiting this loader is a reader: if it is the last to leave, the lookup stops.
            return yield* Effect.acquireUseRelease(
              Effect.sync(() => {
                entry.waiting++
              }),
              () =>
                Effect.gen(function* () {
                  while (true) {
                    const fiber = start(entry)
                    const exit = yield* Fiber.await(fiber)
                    if (!dropped.has(fiber)) return (yield* exit) as A
                  }
                }),
              () =>
                Effect.sync(() => {
                  entry.waiting--
                  abandon(entry)
                }),
            )
          }) as Effect.Effect<A, E, R>,
        size: () => entries.size,
      })
      subscribers.set(client, subscribe)
      return client
    }),
  )
}

/** Each client's way for `use` to read an argument for a component: not part of the service. */
const subscribers = new WeakMap<
  QueryClient["Service"],
  (
    query: AnyQuery,
    arg: unknown,
    services: Context.Context<never>,
  ) => Subscription
>()

/** A query; see `Query`. */
export const make = <Arg, A, E, R>(
  options: QueryOptions<Arg, A, E, R>,
): Query<Arg, A, E, R> => {
  const query: Query<Arg, A, E, R> = {
    name: options.name,
    options,
    keys: (arg) => options.keys?.(arg) ?? [],
    get: (arg) => QueryClient.use((client) => client.fetch(query, arg)),
    use: Effect.fnUntraced(function* (arg) {
      const subscribe = subscribers.get(yield* QueryClient)!
      const services = yield* Effect.context<R>()
      const current = signal<Subscription | undefined>(undefined)
      // The new argument is read before the old one is released, so an argument
      // that encodes the same keeps its lookup instead of stopping it.
      watch(() => {
        const value = arg()
        untrack(() => {
          const previous = current.peek()
          current.set(
            subscribe(query, value, services as Context.Context<never>),
          )
          previous?.release()
        })
      })
      onCleanup(() => current.peek()?.release())
      // A new argument with nothing cached shows the previous one's result, waiting.
      return computed<AsyncResult.AsyncResult<A, E>>((previous) => {
        const result = (current()?.result() ??
          AsyncResult.initial(true)) as AsyncResult.AsyncResult<A, E>
        return result._tag === "Initial" &&
          previous !== undefined &&
          previous._tag !== "Initial"
          ? AsyncResult.waitingFrom(Option.some(previous))
          : result
      })
    }),
  }
  return query
}
