import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { expect } from "vitest"
import { EventLog } from "sigil/log"
import { Actor, Event, Machine, State } from "sigil/machine"
import { Replay } from "sigil/replay"
import { WebMcp } from "sigil/webmcp"

/**
 * The event log, the replay and WebMCP each watch the app through their own
 * hooks, so how their Layers are put together does not matter: chained one
 * way or the other, or merged side by side, all three watch every actor.
 */

const LampState = State({ Off: {}, On: {} })
const LampEvent = Event({ Switch: {} })
const lamp = Machine.make({
  name: "lamp",
  state: LampState,
  event: LampEvent,
  initial: LampState.Off,
}).on([LampState.Off, LampState.On], LampEvent.Switch, ({ state }) =>
  state._tag === "Off" ? LampState.On : LampState.Off,
)

const fakeModelContext = () => {
  const tools = new Set<string>()
  const modelContext: WebMcp.ModelContext = {
    registerTool: (tool, options) => {
      tools.add(tool.name)
      options?.signal?.addEventListener("abort", () => tools.delete(tool.name))
      return Promise.resolve(undefined)
    },
  }
  return { tools, modelContext }
}

const compositions: ReadonlyArray<
  readonly [
    string,
    (mcp: WebMcp.ModelContext) => Layer.Layer<Replay | EventLog>,
  ]
> = [
  [
    "chained, WebMCP inside",
    (mcp) =>
      WebMcp.layerFor(mcp).pipe(
        Layer.provideMerge(Replay.layer),
        Layer.provideMerge(EventLog.layer()),
      ),
  ],
  [
    "chained, WebMCP outside",
    (mcp) =>
      Replay.layer.pipe(
        Layer.provideMerge(EventLog.layer()),
        Layer.provide(WebMcp.layerFor(mcp)),
      ),
  ],
  [
    "chained with Layer.provide",
    (mcp) =>
      Replay.layer.pipe(
        Layer.provide(WebMcp.layerFor(mcp)),
        Layer.provideMerge(EventLog.layer()),
      ),
  ],
  [
    "merged side by side",
    (mcp) =>
      Layer.mergeAll(Replay.layer, WebMcp.layerFor(mcp)).pipe(
        Layer.provideMerge(EventLog.layer()),
      ),
  ],
]

for (const [how, layers] of compositions)
  it.effect(`${how}: the log, the replay and WebMCP all watch`, () => {
    const fake = fakeModelContext()
    return Effect.gen(function* () {
      const lampHandle = yield* Actor.make(lamp)
      lampHandle.send.Switch()
      yield* Effect.yieldNow
      // The log recorded the transition.
      const log = yield* EventLog
      const switched = log
        .entries()
        .find((entry) => entry.kind === "transition" && entry.name === "lamp")
      expect(switched?.detail).toMatchObject({ from: "Off", to: "On" })
      // WebMCP registered the machine's tools.
      expect([...fake.tools].sort()).toEqual(["lamp.Switch", "lamp.state"])
      // The replay shows the past and ignores sends meanwhile.
      const replay = yield* Replay
      const started = log.entries().find((entry) => entry.kind === "actor")!
      yield* replay.goTo(started.seq)
      expect(lampHandle.state()._tag).toBe("Off")
      lampHandle.send.Switch()
      yield* replay.resume
      expect(lampHandle.state()._tag).toBe("On")
    }).pipe(Effect.scoped, Effect.provide(layers(fake.modelContext)))
  })
