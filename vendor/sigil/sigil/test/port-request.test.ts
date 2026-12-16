import { it } from "@effect/vitest"
import { Effect, Exit, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { EventLog } from "sigil/log"
import { Actor, Event, Machine, State } from "sigil/machine"
import { Port } from "sigil/port"

/**
 * `port.request(message, { reply })`: a send that waits for its answer, an
 * incoming message `reply` recognizes; and `listen`, whose mapping skips a
 * message by returning `undefined`.
 */

const ask = Port.make({
  name: "ask",
  incoming: Schema.Union([
    Schema.TaggedStruct("Answer", { id: Schema.String, text: Schema.String }),
    Schema.TaggedStruct("Noise", {}),
  ]),
  outgoing: Schema.TaggedStruct("Question", {
    id: Schema.String,
    text: Schema.String,
  }),
})

const answerTo = (id: string) => (message: typeof ask.incoming.Type) =>
  message._tag === "Answer" && message.id === id ? message.text : undefined

it.effect(
  "an answer sent back at once is not missed: it listens before it sends",
  () =>
    Effect.gen(function* () {
      const app = Port.app(ask)
      // JS land answers synchronously, after some noise and someone else's answer.
      app.ports.ask.subscribe((message) => {
        const { id, text } = message as { id: string; text: string }
        app.ports.ask.send({ _tag: "Noise" })
        app.ports.ask.send({ _tag: "Answer", id: "other", text: "no" })
        app.ports.ask.send({ _tag: "Answer", id, text: text.toUpperCase() })
      })
      const text = yield* ask
        .request(
          { _tag: "Question", id: "q1", text: "hi" },
          { reply: answerTo("q1") },
        )
        .pipe(Effect.provide(app.layer))
      expect(text).toBe("HI")
    }),
)

it.effect("no answer within the timeout fails with PortTimeout", () =>
  Effect.gen(function* () {
    const app = Port.app(ask)
    const waiting = yield* Effect.forkChild(
      ask
        .request(
          { _tag: "Question", id: "q1", text: "hi" },
          { reply: answerTo("q1"), timeout: "2 seconds" },
        )
        .pipe(Effect.provide(app.layer)),
    )
    yield* TestClock.adjust("1999 millis")
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust("1 millis")
    const exit = yield* Fiber.await(waiting)
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]).toMatchObject({
      error: { _tag: "PortTimeout", port: "ask" },
    })
  }),
)

const AskState = State({
  Idle: { heard: Schema.Number, answer: Schema.String },
  Asking: { heard: Schema.Number, answer: Schema.String },
})
const AskEvent = Event({
  Ask: {},
  Answered: { text: Schema.String },
  Heard: {},
})

/** A machine that asks in a task and counts the answers it hears; noise is skipped by `listen`. */
const asker = Machine.make({
  name: "asker",
  state: AskState,
  event: AskEvent,
  initial: AskState.Idle({ heard: 0, answer: "" }),
})
  .spawn([AskState.Idle, AskState.Asking], ({ self }) =>
    ask.listen(self, (message) =>
      message._tag === "Answer" ? AskEvent.Heard : undefined,
    ),
  )
  .on([AskState.Idle, AskState.Asking], AskEvent.Heard, ({ state }) =>
    state._tag === "Idle"
      ? AskState.Idle({ ...state, heard: state.heard + 1 })
      : AskState.Asking({ ...state, heard: state.heard + 1 }),
  )
  .on(AskState.Idle, AskEvent.Ask, ({ state }) => AskState.Asking(state))
  .task(
    AskState.Asking,
    () =>
      ask.request(
        { _tag: "Question", id: "q1", text: "hi" },
        { reply: answerTo("q1") },
      ),
    {
      onSuccess: (text) => AskEvent.Answered({ text }),
      onFailure: (error) => AskEvent.Answered({ text: error._tag }),
    },
  )
  .on(AskState.Asking, AskEvent.Answered, ({ state, event }) =>
    AskState.Idle({ heard: state.heard, answer: event.text }),
  )

it.effect(
  "a task asks and its answer becomes an event; listen skips what it maps to undefined",
  () =>
    Effect.gen(function* () {
      const app = Port.app(ask)
      app.ports.ask.subscribe(() => {
        app.ports.ask.send({ _tag: "Noise" })
        app.ports.ask.send({ _tag: "Answer", id: "q1", text: "yes" })
      })
      yield* Effect.gen(function* () {
        const handle = yield* Actor.make(asker)
        handle.send.Ask()
        const done = yield* handle.until((state) => state.answer !== "")
        // One answer heard (the noise was skipped, not sent as an event), and it answered the task.
        expect(done).toEqual(AskState.Idle({ heard: 1, answer: "yes" }))
        // The request and its answer are recorded like any port message.
        const log = yield* EventLog
        expect(
          log
            .entries()
            .filter((entry) => entry.kind === "port")
            .map((entry) => entry.detail),
        ).toEqual([
          {
            direction: "out",
            message: { _tag: "Question", id: "q1", text: "hi" },
          },
          { direction: "in", message: { _tag: "Noise" } },
          {
            direction: "in",
            message: { _tag: "Answer", id: "q1", text: "yes" },
          },
        ])
      }).pipe(
        Effect.scoped,
        Effect.provide(app.layer.pipe(Layer.provideMerge(EventLog.layer()))),
      )
    }),
)
