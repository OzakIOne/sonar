import { it } from "@effect/vitest"
import {
  Data,
  Effect,
  Exit,
  Latch,
  Logger,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect } from "vitest"
import { Online } from "sigil/online"
import { Outbox } from "sigil/outbox"

class NetworkError extends Data.TaggedError("NetworkError") {}
class Refused extends Data.TaggedError("Refused") {}

const Note = Schema.Struct({ text: Schema.String })
type Note = typeof Note.Type

/** A server that applies a write once per idempotency key; `answer` decides each attempt. */
const makeServer = (
  answer: (
    note: Note,
    attempt: number,
  ) => Effect.Effect<void, NetworkError | Refused> = () => Effect.void,
) => {
  const attempts: Array<{ text: string; key: string }> = []
  const applied = new Map<string, string>()
  const send = Effect.fnUntraced(function* (note: Note, key: string) {
    attempts.push({ text: note.text, key })
    yield* answer(note, attempts.filter((a) => a.text === note.text).length)
    if (!applied.has(key)) applied.set(key, note.text)
  })
  return { send, attempts, applied }
}

const options = (name: string, server: ReturnType<typeof makeServer>) => ({
  name,
  item: Note,
  send: server.send,
  isRefused: (error: NetworkError | Refused) => error._tag === "Refused",
  retry: Schedule.spaced("2 millis"),
})

/** Polls until `check` holds (2 s at most). */
const eventually = Effect.fnUntraced(function* (check: () => boolean) {
  for (let i = 0; i < 1000; i++) {
    if (check()) return
    yield* Effect.sleep(2)
  }
  expect.fail("condition never held")
})

const savedKeys = Effect.fnUntraced(function* (name: string) {
  const store = yield* KeyValueStore.KeyValueStore
  return yield* KeyValueStore.prefix(store, `sigil/outbox/${name}/`).keys
}, Effect.orDie)

const withOnline = (latch: Latch.Latch) =>
  Effect.provideService(Online, { wait: latch.await, reconnects: Stream.never })

const test = (
  name: string,
  body: () => Effect.Effect<void, unknown, KeyValueStore.KeyValueStore>,
) => it.live(name, () => body().pipe(Effect.provide(KeyValueStore.layerMemory)))

test("a write is saved before add returns, and before it is sent", () =>
  Effect.gen(function* () {
    const savedWhenSent: Array<ReadonlyArray<string>> = []
    const server = makeServer()
    const scope = yield* Scope.make()
    const outbox = yield* Outbox.make({
      ...options("notes", server),
      send: Effect.fnUntraced(function* (note: Note, key: string) {
        savedWhenSent.push(yield* savedKeys("notes"))
        yield* server.send(note, key)
      }),
    }).pipe(Scope.provide(scope))
    const id = yield* outbox.add({ text: "a" })
    expect(yield* savedKeys("notes")).toEqual([`pending/${id}`])
    yield* eventually(() => outbox.pending().length === 0)
    expect(savedWhenSent).toEqual([[`pending/${id}`]])
    expect(yield* savedKeys("notes")).toEqual([])
    yield* Scope.close(scope, Exit.void)
  }))

test("writes left by a closed tab are sent by the next session with the same keys, once", () =>
  Effect.gen(function* () {
    const offline = yield* Latch.make(false)
    const first = makeServer()
    const tab = yield* Scope.make()
    const outbox = yield* Outbox.make(options("notes", first)).pipe(
      withOnline(offline),
      Scope.provide(tab),
    )
    const a = yield* outbox.add({ text: "a" })
    const b = yield* outbox.add({ text: "b" })
    expect(outbox.pending().map((e) => e.id)).toEqual([a, b])
    yield* Scope.close(tab, Exit.void)
    expect(first.attempts).toEqual([])

    const server = makeServer()
    const next = yield* Scope.make()
    const reopened = yield* Outbox.make(options("notes", server)).pipe(
      Scope.provide(next),
    )
    expect(reopened.pending().map((e) => e.id)).toEqual([a, b])
    yield* eventually(() => reopened.pending().length === 0)
    expect(server.attempts).toEqual([
      { text: "a", key: a },
      { text: "b", key: b },
    ])
    expect(yield* savedKeys("notes")).toEqual([])
    yield* Scope.close(next, Exit.void)
  }))

test("a write the network loses is retried until the server takes it", () =>
  Effect.gen(function* () {
    const server = makeServer((_, attempt) =>
      attempt <= 3 ? Effect.fail(new NetworkError()) : Effect.void,
    )
    const outbox = yield* Outbox.make(options("notes", server))
    const id = yield* outbox.add({ text: "a" })
    yield* eventually(() => outbox.pending().length === 0)
    expect(server.attempts.length).toBe(4)
    expect(new Set(server.attempts.map((a) => a.key))).toEqual(new Set([id]))
    expect([...server.applied.values()]).toEqual(["a"])
    expect(outbox.dead()).toEqual([])
  }).pipe(Effect.scoped))

test("offline, the sender waits; online, it sends", () =>
  Effect.gen(function* () {
    const online = yield* Latch.make(false)
    const server = makeServer()
    const outbox = yield* Outbox.make(options("notes", server)).pipe(
      withOnline(online),
    )
    yield* outbox.add({ text: "a" })
    yield* Effect.sleep(30)
    expect(server.attempts).toEqual([])
    expect(outbox.pending().length).toBe(1)
    yield* online.open
    yield* eventually(() => outbox.pending().length === 0)
    expect([...server.applied.values()]).toEqual(["a"])
  }).pipe(Effect.scoped))

test("a refused write goes to the dead letters with a warning; retry and discard", () =>
  Effect.gen(function* () {
    const messages: Array<string> = []
    let refuse = true
    const server = makeServer((note) =>
      refuse && note.text.startsWith("bad")
        ? Effect.fail(new Refused())
        : Effect.void,
    )
    const outbox = yield* Outbox.make(options("notes", server)).pipe(
      Effect.provide(
        Logger.layer([
          Logger.make(({ message }) => {
            messages.push([message].flat().join(" "))
          }),
        ]),
      ),
    )
    const bad = yield* outbox.add({ text: "bad 1" })
    yield* outbox.add({ text: "good" })
    yield* eventually(() => outbox.pending().length === 0)
    expect(outbox.dead()).toMatchObject([{ id: bad, item: { text: "bad 1" } }])
    expect(outbox.dead()[0]!.reason).toContain("Refused")
    expect([...server.applied.values()]).toEqual(["good"])
    expect(server.attempts.filter((a) => a.key === bad).length).toBe(1)
    expect(
      messages.filter((m) => m.includes("[SIGIL_DEAD_LETTER]")),
    ).toHaveLength(1)
    expect(messages.join("\n")).toContain("notes")

    refuse = false
    yield* outbox.retry(bad)
    yield* eventually(() => server.applied.has(bad))
    expect(server.applied.get(bad)).toBe("bad 1")
    expect(outbox.dead()).toEqual([])

    refuse = true
    const worse = yield* outbox.add({ text: "bad 2" })
    yield* eventually(() => outbox.dead().length === 1)
    yield* outbox.discard(worse)
    expect(outbox.dead()).toEqual([])
    expect(yield* savedKeys("notes")).toEqual([])
    expect(server.applied.has(worse)).toBe(false)
  }).pipe(Effect.scoped))

test("writes are sent one at a time, in the order they were added", () =>
  Effect.gen(function* () {
    let inFlight = 0
    let most = 0
    const server = makeServer(() =>
      Effect.gen(function* () {
        inFlight++
        most = Math.max(most, inFlight)
        yield* Effect.sleep(3)
        inFlight--
      }),
    )
    const outbox = yield* Outbox.make(options("notes", server))
    const texts = ["1", "2", "3", "4", "5", "6"]
    for (const text of texts) yield* outbox.add({ text })
    yield* eventually(() => outbox.pending().length === 0)
    expect(server.attempts.map((a) => a.text)).toEqual(texts)
    expect(most).toBe(1)
  }).pipe(Effect.scoped))

test("closing the Scope stops the sender and loses nothing", () =>
  Effect.gen(function* () {
    const serverUp = yield* Latch.make(false)
    const server = makeServer(() => serverUp.await)
    const scope = yield* Scope.make()
    const outbox = yield* Outbox.make(options("notes", server)).pipe(
      Scope.provide(scope),
    )
    const a = yield* outbox.add({ text: "a" })
    yield* eventually(() => server.attempts.length === 1)
    yield* Scope.close(scope, Exit.void)
    yield* serverUp.open
    yield* Effect.sleep(20)
    expect(server.applied.size).toBe(0)
    expect(yield* savedKeys("notes")).toEqual([`pending/${a}`])
  }))

test("a write saved by another tab wakes this tab's sender", () =>
  Effect.gen(function* () {
    const server = makeServer()
    const outbox = yield* Outbox.make(options("notes", server))
    yield* Effect.sleep(5)
    const otherTab = KeyValueStore.toSchemaStore(
      KeyValueStore.prefix(
        yield* KeyValueStore.KeyValueStore,
        "sigil/outbox/notes/pending/",
      ),
      Schema.Struct({ seq: Schema.Int, item: Note }),
    )
    yield* otherTab.set("other-tab", {
      seq: 1,
      item: { text: "from the other tab" },
    })
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "sigil/outbox/notes/pending/other-tab",
      }),
    )
    yield* eventually(() => server.applied.has("other-tab"))
    // The server records the write before the outbox drops it from pending.
    yield* eventually(() => outbox.pending().length === 0)
    expect(server.applied.size).toBe(1)
  }).pipe(Effect.scoped))

test("a send that dies is not retried: it goes to the dead letters", () =>
  Effect.gen(function* () {
    const server = makeServer(() => Effect.die("bug in send"))
    const outbox = yield* Outbox.make(options("notes", server))
    const id = yield* outbox.add({ text: "a" })
    yield* eventually(() => outbox.dead().length === 1)
    expect(outbox.dead()[0]).toMatchObject({ id, item: { text: "a" } })
    expect(outbox.dead()[0]!.reason).toContain("bug in send")
    expect(server.attempts.length).toBe(1)
  }).pipe(Effect.scoped))
