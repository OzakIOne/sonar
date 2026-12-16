import {
  Cause,
  Duration,
  Effect,
  Latch,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { SecureRandom } from "effect/crypto"
import { KeyValueStore } from "effect/persistence"
import { SIGIL_DEAD_LETTER, diagnose } from "../diagnostics/index.ts"
import { Online } from "../online/online.ts"
import { type Accessor, batch, signal } from "../signal/core.ts"

/**
 * An outbox: writes saved on the device first, then sent to the server one at
 * a time, in order, by a sender fiber that lives as long as the outbox's
 * Scope. A write survives a closed tab: the next session sends it again with
 * the same idempotency key, so the server can ignore a write it already has.
 * A write the network loses is retried; a write the server refuses moves to
 * the dead letters, where the user retries or discards it.
 */

export interface OutboxOptions<A, I, E, R> {
  /** Unique among the app's outboxes: names its storage and its lock across tabs. */
  readonly name: string
  /** The Schema of one write, used to save it. */
  readonly item: Schema.Codec<A, I>
  /** Sends one write. The server should apply a write only once per `idempotencyKey`. */
  readonly send: (item: A, idempotencyKey: string) => Effect.Effect<void, E, R>
  /** True when the server refused the write (dead letter); false (the default) retries it. */
  readonly isRefused?: (error: E) => boolean
  /** How a write is retried. Default: exponential from 250 ms, at most 30 s apart, forever. */
  readonly retry?: Schedule.Schedule<unknown, E>
}

/** A saved write. Its `id` is its idempotency key. */
export interface Entry<A> {
  readonly id: string
  readonly item: A
}

/** A write the server refused, with the reason. */
export interface DeadLetter<A> extends Entry<A> {
  readonly reason: string
}

export interface Outbox<A> {
  readonly name: string
  /** Saves `item` with a new idempotency key, then wakes the sender. Succeeds with the key once saved. */
  readonly add: (
    item: A,
  ) => Effect.Effect<
    string,
    KeyValueStore.KeyValueStoreError | Schema.SchemaError
  >
  /** Saved writes the server has not confirmed yet, oldest first. */
  readonly pending: Accessor<ReadonlyArray<Entry<A>>>
  /** Writes the server refused. */
  readonly dead: Accessor<ReadonlyArray<DeadLetter<A>>>
  /** Sends a dead letter again, with its idempotency key. */
  readonly retry: (id: string) => Effect.Effect<void>
  /** Forgets a dead letter. */
  readonly discard: (id: string) => Effect.Effect<void>
}

const defaultRetry = Schedule.exponential("250 millis").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(30))),
  ),
)

const bySeq = <S extends { readonly seq: number; readonly id: string }>(
  entries: ReadonlyArray<S>,
): ReadonlyArray<S> =>
  entries.toSorted((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))

/** Holds `navigator.locks`' lock `name` until the Scope closes; does nothing where there are no locks. */
const holdLock = (name: string): Effect.Effect<void, never, Scope.Scope> =>
  Effect.suspend(() => {
    // happy-dom and some browsers have `navigator.locks === null`
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks
    if (locks == null) return Effect.void
    const abort = new AbortController()
    const held = Promise.withResolvers<void>()
    return Effect.addFinalizer(() =>
      Effect.sync(() => {
        abort.abort()
        held.resolve()
      }),
    ).pipe(
      Effect.andThen(
        Effect.callback<void>((resume) => {
          locks
            .request(name, { signal: abort.signal }, () => {
              resume(Effect.void)
              return held.promise
            })
            // a lock manager that refuses (not an abort) leaves this tab to send alone
            .catch(() => {
              if (!abort.signal.aborted) resume(Effect.void)
            })
        }),
      ),
    )
  })

/**
 * Makes an outbox and starts its sender for the current Scope. Writes saved
 * by an earlier session are loaded and sent first, with their keys.
 */
export const make = Effect.fnUntraced(function* <A, I, E, R>(
  options: OutboxOptions<A, I, E, R>,
): Effect.fn.Return<
  Outbox<A>,
  never,
  KeyValueStore.KeyValueStore | Scope.Scope | R
> {
  const store = yield* KeyValueStore.KeyValueStore
  const online = yield* Online
  const random = yield* Effect.serviceOption(SecureRandom.SecureRandom)
  const newKey = Option.match(random, {
    onNone: () => Effect.sync(() => SecureRandom.uuidV7Unsafe()),
    onSome: (random) => random.uuidV7(),
  })
  const isRefused = options.isRefused ?? (() => false)
  const prefix = `sigil/outbox/${options.name}/`
  const Saved = Schema.Struct({ seq: Schema.Int, item: options.item })
  const Buried = Schema.Struct({
    seq: Schema.Int,
    item: options.item,
    reason: Schema.String,
  })
  const waiting = KeyValueStore.toSchemaStore(
    KeyValueStore.prefix(store, `${prefix}pending/`),
    Saved,
  )
  const buried = KeyValueStore.toSchemaStore(
    KeyValueStore.prefix(store, `${prefix}dead/`),
    Buried,
  )

  const readAll = <
    S extends Schema.Constraint & { readonly Type: { readonly seq: number } },
  >(
    from: KeyValueStore.SchemaStore<S>,
  ): Effect.Effect<
    ReadonlyArray<S["Type"] & { readonly id: string }>,
    KeyValueStore.KeyValueStoreError,
    S["DecodingServices"]
  > =>
    Effect.flatMap(from.keys, (ids) =>
      Effect.forEach(ids, (id) =>
        from.get(id).pipe(
          Effect.map(Option.map((saved) => ({ id, ...saved }))),
          // saved by another version of the app: left in storage, not sent
          Effect.catchTag("SchemaError", (error) =>
            Effect.as(
              Effect.logWarning(
                `sigil/outbox ${options.name}: could not read ${id}`,
                error,
              ),
              Option.none(),
            ),
          ),
        ),
      ),
    ).pipe(Effect.map((found) => bySeq(found.flatMap(Option.toArray))))

  const pending = signal<ReadonlyArray<Entry<A>>>([])
  const dead = signal<ReadonlyArray<DeadLetter<A>>>([])
  let lastSeq = 0
  const wake = yield* Latch.make(true)

  /** Reads storage into `pending` and `dead`; returns the saved writes. */
  const reload = Effect.gen(function* () {
    const saved = yield* readAll(waiting)
    const lost = yield* readAll(buried)
    for (const { seq } of [...saved, ...lost]) lastSeq = Math.max(lastSeq, seq)
    batch(() => {
      pending.set(saved.map(({ id, item }) => ({ id, item })))
      dead.set(lost.map(({ id, item, reason }) => ({ id, item, reason })))
    })
    return saved
  }).pipe(Effect.orDie)

  const add = Effect.fnUntraced(function* (item: A) {
    const id = yield* newKey
    lastSeq += 1
    yield* waiting.set(id, { seq: lastSeq, item })
    pending.update((entries) => [...entries, { id, item }])
    yield* wake.open
    return id
  })

  const bury = Effect.fnUntraced(function* (
    entry: Entry<A> & { readonly seq: number },
    reason: string,
  ) {
    yield* buried.set(entry.id, { seq: entry.seq, item: entry.item, reason })
    yield* waiting.remove(entry.id)
    yield* diagnose(SIGIL_DEAD_LETTER, { where: options.name, cause: reason })
  }, Effect.orDie)

  /** Sends the oldest saved write, or waits for one. */
  const round = Effect.gen(function* () {
    yield* wake.close
    const [next] = yield* reload
    if (next === undefined) return yield* wake.await
    yield* online.wait.pipe(
      Effect.andThen(Effect.suspend(() => options.send(next.item, next.id))),
      Effect.retry({
        schedule: options.retry ?? defaultRetry,
        while: (error) => !isRefused(error),
      }),
      Effect.matchCauseEffect({
        onSuccess: () => Effect.orDie(waiting.remove(next.id)),
        onFailure: (cause) =>
          Option.match(Cause.findErrorOption(cause), {
            // a defect or an interruption from `send` is not worth retrying either
            onNone: () => bury(next, Cause.pretty(cause)),
            onSome: (error) =>
              isRefused(error)
                ? bury(next, Cause.pretty(cause))
                : // the retry schedule gave up: kept, sent again on the next wake
                  wake.await,
          }),
      }),
    )
  })

  const retry = Effect.fnUntraced(function* (id: string) {
    const found = yield* buried.get(id)
    if (Option.isSome(found)) {
      const { seq, item } = found.value
      yield* waiting.set(id, { seq, item })
      yield* buried.remove(id)
    }
    yield* reload
    yield* wake.open
  }, Effect.orDie)

  const discard = (id: string) =>
    Effect.andThen(buried.remove(id), reload).pipe(Effect.orDie)

  yield* reload
  yield* Effect.forkScoped(
    Effect.scoped(
      Effect.andThen(
        holdLock(`sigil/outbox/${options.name}`),
        Effect.forever(round),
      ),
    ),
  )

  // another tab saved or sent a write: show it, and send it if this tab holds the lock
  if (typeof window !== "undefined") {
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(prefix)) wake.openUnsafe()
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => window.addEventListener("storage", changed)),
      () => Effect.sync(() => window.removeEventListener("storage", changed)),
    )
  }

  return {
    name: options.name,
    add,
    pending,
    dead,
    retry,
    discard,
  } satisfies Outbox<A>
})
