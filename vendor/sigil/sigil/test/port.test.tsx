import { it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { expect } from "vitest"
import { render } from "sigil/dom"
import { EventLog } from "sigil/log"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { Port } from "sigil/port"
import { Recording, Replay } from "sigil/replay"
import { Chat, chat } from "./chat.tsx"

const mount = Effect.gen(function* () {
  const container = document.createElement("div")
  document.body.append(container)
  yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
  yield* render(Chat(), container)
  const lines = () =>
    [...container.querySelectorAll("li")].map((li) => li.textContent)
  const click = () => container.querySelector<HTMLElement>("#say")!.click()
  const button = () => container.querySelector("#say")!.textContent
  return { container, lines, click, button }
})

const until = Effect.fnUntraced(function* (ok: () => boolean, what: string) {
  for (let i = 0; i < 200; i++) {
    if (ok()) return
    yield* Effect.sleep(5)
  }
  throw new Error(`timed out waiting: ${what}`)
})

/** A fresh JS-land connection, with an event log and a replay over it. */
const connected = () => {
  const app = Port.app(chat)
  const layer = app.layer.pipe(
    Layer.provideMerge(Layer.fresh(Replay.layer)),
    Layer.provideMerge(EventLog.layer()),
  )
  return { ports: app.ports, layer }
}

const portEntries = Effect.map(EventLog, (log) =>
  log
    .entries()
    .filter((entry) => entry.kind === "port")
    .map((entry) => entry.detail),
)

it.live(
  "a message sent into the port changes the DOM through a machine; a send goes out",
  () => {
    const { ports, layer } = connected()
    // Sent before the app runs: held until the port is connected.
    expect(ports.chat.send({ _tag: "Joined", who: "ada" })).toBe(true)
    return Effect.gen(function* () {
      const out: Array<unknown> = []
      ports.chat.subscribe((message) => out.push(message))
      const { lines, click, button } = yield* mount
      // `Joined` came before the machine listened: nothing was there to hear it.
      expect(lines()).toEqual([])
      expect(ports.chat.send({ _tag: "Said", from: "ada", text: "hi" })).toBe(
        true,
      )
      expect(lines()).toEqual(["ada: hi"])
      click()
      yield* until(() => button() === "Room", "the send's task to end")
      expect(out).toEqual([{ _tag: "Say", text: "hello" }])
      expect(lines()).toEqual(["ada: hi", "me: hello"])
      expect(yield* portEntries).toEqual([
        { direction: "in", message: { _tag: "Joined", who: "ada" } },
        { direction: "in", message: { _tag: "Said", from: "ada", text: "hi" } },
        { direction: "out", message: { _tag: "Say", text: "hello" } },
      ])
    }).pipe(Effect.scoped, Effect.provide(layer))
  },
)

it.live(
  "a message the incoming Schema rejects is reported and never reaches state",
  () => {
    const { ports, layer } = connected()
    return Effect.gen(function* () {
      const { lines } = yield* mount
      const wrong = { _tag: "Said", from: "ada" } as never
      expect(ports.chat.send(wrong)).toBe(false)
      expect(ports.chat.send({ _tag: "Left", who: "bob" } as never)).toBe(false)
      expect(lines()).toEqual([])
      const log = yield* EventLog
      const diagnostics = log
        .entries()
        .filter((entry) => entry.kind === "diagnostic")
      expect(diagnostics.map((entry) => entry.name)).toEqual([
        "SIGIL_PORT_REJECTED",
        "SIGIL_PORT_REJECTED",
      ])
      expect(diagnostics[0]!.detail).toMatchObject({
        where: expect.stringContaining('port "chat"'),
      })
      expect(yield* portEntries).toEqual([])
      // The port still works after a rejection.
      ports.chat.send({ _tag: "Joined", who: "bob" })
      expect(lines()).toEqual(["bob joined"])
    }).pipe(Effect.scoped, Effect.provide(layer))
  },
)

it.live(
  "while travelling, incoming messages are held until resume and nothing is sent again",
  () => {
    const { ports, layer } = connected()
    return Effect.gen(function* () {
      const out: Array<unknown> = []
      ports.chat.subscribe((message) => out.push(message))
      const { lines, click, button } = yield* mount
      ports.chat.send({ _tag: "Joined", who: "ada" })
      click()
      yield* until(() => button() === "Room", "the send's task to end")
      expect(out).toHaveLength(1)
      const replay = yield* Replay
      const log = yield* EventLog
      const sending = log
        .entries()
        .find(
          (entry) =>
            entry.kind === "transition" &&
            (entry.detail as { to: string }).to === "Sending",
        )!
      // Back to the moment the send started: its task does not run again.
      yield* replay.goTo(sending.seq)
      expect(button()).toBe("Sending")
      expect(lines()).toEqual(["ada joined"])
      yield* Effect.sleep(20)
      expect(out).toHaveLength(1)
      // A message coming in now is held: the past stays on screen.
      expect(ports.chat.send({ _tag: "Said", from: "bob", text: "yo" })).toBe(
        true,
      )
      expect(lines()).toEqual(["ada joined"])
      expect(yield* portEntries).toHaveLength(2)
      // Live again: the held message is delivered, after the live state.
      yield* replay.resume
      expect(button()).toBe("Room")
      expect(lines()).toEqual(["ada joined", "me: hello", "bob: yo"])
      expect(out).toHaveLength(1)
      expect((yield* portEntries).at(-1)).toEqual({
        direction: "in",
        message: { _tag: "Said", from: "bob", text: "yo" },
      })
    }).pipe(Effect.scoped, Effect.provide(layer))
  },
)

const JsonRecording = Schema.fromJsonString(Recording)

it.live(
  "a recording with port messages replays into a fresh app with the same DOM",
  () =>
    Effect.gen(function* () {
      const first = connected()
      const recorded = yield* Effect.gen(function* () {
        const { container, click, button } = yield* mount
        first.ports.chat.send({ _tag: "Joined", who: "ada" })
        first.ports.chat.send({ _tag: "Said", from: "ada", text: "hi" })
        click()
        yield* until(() => button() === "Room", "the send's task to end")
        const recording = (yield* Replay).recording()
        // The recording says what came in and went out, Schema-encoded.
        expect(
          recording.entries
            .filter((entry) => entry.kind === "port")
            .map((entry) => entry.detail),
        ).toEqual([
          { direction: "in", message: { _tag: "Joined", who: "ada" } },
          {
            direction: "in",
            message: { _tag: "Said", from: "ada", text: "hi" },
          },
          { direction: "out", message: { _tag: "Say", text: "hello" } },
        ])
        return {
          html: container.innerHTML,
          json: yield* Schema.encodeEffect(JsonRecording)(recording),
        }
      }).pipe(Effect.scoped, Effect.provide(first.layer))

      const second = connected()
      yield* Effect.gen(function* () {
        const out: Array<unknown> = []
        second.ports.chat.subscribe((message) => out.push(message))
        const { container, lines } = yield* mount
        expect(lines()).toEqual([])
        const replay = yield* Replay
        yield* replay.load(
          yield* Schema.decodeEffect(JsonRecording)(recorded.json),
        )
        expect(lines()).toEqual(["ada joined", "ada: hi", "me: hello"])
        expect(container.innerHTML).toBe(recorded.html)
        yield* Effect.sleep(20)
        expect(out).toEqual([])
      }).pipe(Effect.scoped, Effect.provide(second.layer))
    }),
)

/** A radio that listens to the chat only while `On`. */
const RadioState = State({
  On: { heard: Schema.Number },
  Off: { heard: Schema.Number },
})
const RadioEvent = Event({ Heard: {}, Toggle: {} })
const radio = Machine.make({
  name: "radio",
  state: RadioState,
  event: RadioEvent,
  initial: RadioState.On({ heard: 0 }),
})
  .spawn(RadioState.On, ({ self }) => chat.listen(self, () => RadioEvent.Heard))
  .on(RadioState.On, RadioEvent.Heard, ({ state }) =>
    RadioState.On({ heard: state.heard + 1 }),
  )
  .on(RadioState.Off, RadioEvent.Heard, ({ state }) =>
    RadioState.Off({ heard: state.heard + 1 }),
  )
  .on(RadioState.On, RadioEvent.Toggle, ({ state }) =>
    RadioState.Off({ heard: state.heard }),
  )
  .on(RadioState.Off, RadioEvent.Toggle, ({ state }) =>
    RadioState.On({ heard: state.heard }),
  )

it.live(
  "a state listens to the port only while it is the current state",
  () => {
    const { ports, layer } = connected()
    return Effect.gen(function* () {
      const handle = yield* useMachine(radio)
      const heard = handle.select((state) => state.heard)
      yield* Effect.sleep(5)
      ports.chat.send({ _tag: "Joined", who: "ada" })
      expect(heard()).toBe(1)
      handle.send.Toggle()
      yield* Effect.sleep(5)
      ports.chat.send({ _tag: "Joined", who: "bob" })
      expect(heard()).toBe(1)
      handle.send.Toggle()
      yield* Effect.sleep(5)
      ports.chat.send({ _tag: "Joined", who: "carol" })
      expect(heard()).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(layer))
  },
)
