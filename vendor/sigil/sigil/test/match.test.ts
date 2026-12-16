import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { component, Match } from "sigil/render"
import {
  Event,
  Machine,
  type MachineHandle,
  State,
  useMachine,
} from "sigil/machine"
import { renderToString } from "sigil/tree"

/** `Match` switches a view over a handle's state tag; each case is built once per entry. */

const FeedState = State({
  Offline: {},
  Live: {},
  Retrying: { attempt: Schema.Number },
})
const FeedEvent = Event({
  Connect: {},
  Fail: {},
  Drop: {},
})
const feed = Machine.make({
  name: "feed",
  state: FeedState,
  event: FeedEvent,
  initial: FeedState.Offline,
})
  .on(FeedState.Offline, FeedEvent.Connect, () => FeedState.Live)
  .on(FeedState.Live, FeedEvent.Fail, () => FeedState.Retrying({ attempt: 1 }))
  .on(FeedState.Retrying, FeedEvent.Fail, ({ state }) =>
    FeedState.Retrying({ attempt: state.attempt + 1 }),
  )
  .on(FeedState.Retrying, FeedEvent.Connect, () => FeedState.Live)
  .on(
    [FeedState.Live, FeedState.Retrying],
    FeedEvent.Drop,
    () => FeedState.Offline,
  )

type FeedHandle = MachineHandle<typeof FeedState.Type, typeof FeedEvent.Type>

it.effect(
  "renders the case of the current tag, built once per entry into it",
  () =>
    Effect.gen(function* () {
      const built = { Offline: 0, Live: 0, Retrying: 0 }
      let handle!: FeedHandle
      const Status = component(() =>
        Effect.gen(function* () {
          handle = yield* useMachine(feed)
          return h.p(
            Match(handle, {
              Offline: () => (built.Offline++, "offline"),
              Live: () => (built.Live++, h.strong("live")),
              Retrying: (state) => (
                built.Retrying++,
                h.span("retry ", () => `${state().attempt}`)
              ),
            }),
          )
        }),
      )
      const container = document.createElement("div")
      yield* render(Status(), container)
      expect(container.textContent).toBe("offline")

      handle.send.Connect()
      expect(container.textContent).toBe("live")
      handle.send.Fail()
      expect(container.textContent).toBe("retry 1")
      const span = container.querySelector("span")
      // A change within the tag updates the text in place: the case is not built again.
      handle.send.Fail()
      handle.send.Fail()
      expect(container.textContent).toBe("retry 3")
      expect(container.querySelector("span")).toBe(span)
      expect(built).toEqual({ Offline: 1, Live: 1, Retrying: 1 })

      // Leaving and entering again builds the case again.
      handle.send.Connect()
      handle.send.Fail()
      expect(container.textContent).toBe("retry 1")
      expect(container.querySelector("span")).not.toBe(span)
      handle.send.Drop()
      expect(container.textContent).toBe("offline")
      expect(built).toEqual({ Offline: 2, Live: 2, Retrying: 2 })
    }).pipe(Effect.scoped),
)

it.effect("a case that reads its state once does not rebuild on a change", () =>
  Effect.gen(function* () {
    let handle!: FeedHandle
    let builds = 0
    const Status = component(() =>
      Effect.gen(function* () {
        handle = yield* useMachine(feed, {})
        return h.p(
          Match(handle, {
            Offline: () => "offline",
            Live: () => "live",
            // Read while building: the first attempt, and no subscription.
            Retrying: (state) => (builds++, `retry from ${state().attempt}`),
          }),
        )
      }),
    )
    const container = document.createElement("div")
    yield* render(Status(), container)
    handle.send.Connect()
    handle.send.Fail()
    handle.send.Fail()
    expect(container.textContent).toBe("retry from 1")
    expect(builds).toBe(1)
  }).pipe(Effect.scoped),
)

it.effect("renders on the tree host", () =>
  Effect.gen(function* () {
    const Status = component(() =>
      Effect.map(useMachine(feed), (handle) =>
        h.p(
          Match(handle, {
            Offline: () => "offline",
            Live: () => "live",
            Retrying: () => "retrying",
          }),
        ),
      ),
    )
    expect(yield* renderToString(Status())).toContain("<p>")
    expect(yield* renderToString(Status())).toContain("offline")
  }),
)
