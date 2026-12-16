import { it } from "@effect/vitest"
import { Effect, ErrorReporter, Redacted, Schema } from "effect"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { component } from "sigil/render"
import { EventLog } from "sigil/log"
import {
  Actor,
  Event,
  Machine,
  simulate,
  State,
  useMachine,
  valueMachine,
} from "sigil/machine"
import { watch } from "sigil/signal"
import { part } from "../src/instrumentation/instrumentation.ts"
import { check, role, Scene } from "sigil/test"
import { WebMcp } from "sigil/webmcp"

/**
 * sigil's own machine runtime: `Machine.make`, `Actor.make` (a machine
 * outside a component), `simulate`, and what the actor reports.
 */

const DoorState = State({
  Closed: {},
  Open: { by: Schema.String },
  Locked: {},
})
const DoorEvent = Event({
  Open: { by: Schema.String },
  Close: {},
  Lock: {},
})
const door = Machine.make({
  name: "door",
  state: DoorState,
  event: DoorEvent,
  initial: DoorState.Closed,
})
  .on(DoorState.Closed, DoorEvent.Open, ({ event }) =>
    DoorState.Open({ by: event.by }),
  )
  .on(DoorState.Open, DoorEvent.Close, () => DoorState.Closed)
  .on(DoorState.Closed, DoorEvent.Lock, () => DoorState.Locked)
  // Only its owner locks an open door.
  .when(
    DoorState.Open,
    DoorEvent.Lock,
    ({ state }) => state.by === "owner",
    () => DoorState.Locked,
  )

/** As JSON text, to search for a secret. */
const text = (value: unknown): string => JSON.stringify(value)

const reporting = (reported: Array<unknown>) =>
  Effect.provideService(
    ErrorReporter.CurrentErrorReporters,
    new Set([ErrorReporter.make(({ cause }) => void reported.push(cause))]),
  )

it.effect("a subscriber that throws is reported, and the machine goes on", () =>
  Effect.gen(function* () {
    const reported: Array<unknown> = []
    const handle = yield* Actor.make(door).pipe(reporting(reported))
    let first = true
    watch(() => {
      handle.state()
      if (first) return void (first = false)
      throw new Error("a broken binding")
    })
    handle.send.Open({ by: "ada" })
    yield* Effect.yieldNow
    expect(reported).toHaveLength(1)
    handle.send.Close()
    expect(handle.state()._tag).toBe("Closed")
  }).pipe(Effect.scoped),
)

it.effect("an inspector that throws is reported, and the machine goes on", () =>
  Effect.gen(function* () {
    const reported: Array<unknown> = []
    const handle = yield* Actor.make(door).pipe(
      Effect.provideService(part("test/runtime"), {
        actor: () =>
          Effect.succeed({
            inspect: (event) => {
              if (event.type === "@machine.transition")
                throw new Error("broken")
            },
          }),
      }),
      reporting(reported),
    )
    handle.send.Open({ by: "ada" })
    yield* Effect.yieldNow
    expect(handle.state()._tag).toBe("Open")
    expect(reported).toHaveLength(1)
  }).pipe(Effect.scoped),
)

it.effect(
  "Actor.make runs a machine outside a component, recorded in the event log under its name",
  () =>
    Effect.gen(function* () {
      const log = yield* EventLog
      yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* Actor.make(door)
          const by = handle.select((state) =>
            state._tag === "Open" ? state.by : undefined,
          )
          handle.send.Open({ by: "ada" })
          expect(by()).toBe("ada")
        }),
      )
      const machine = log
        .entries()
        .filter(
          (entry) => entry.kind === "actor" || entry.kind === "transition",
        )
        .map((entry) => [entry.kind, entry.name, entry.detail])
      expect(machine).toEqual([
        [
          "actor",
          "door",
          { actor: "door#1", phase: "start", state: { _tag: "Closed" } },
        ],
        [
          "transition",
          "door",
          {
            actor: "door#1",
            from: "Closed",
            to: "Open",
            event: "Open",
            fields: { by: "ada" },
            state: { _tag: "Open", by: "ada" },
          },
        ],
        ["actor", "door", { actor: "door#1", phase: "stop" }],
      ])
    }).pipe(Effect.provide(EventLog.layer())),
)

it.effect(
  "can tells whether the current state takes an event, guards included",
  () =>
    Effect.gen(function* () {
      const handle = yield* Actor.make(door)
      const seen: Array<boolean> = []
      watch(() => void seen.push(handle.can.Close()))
      expect(handle.can.Open()).toBe(true)
      expect(handle.can.Lock()).toBe(true)
      handle.send.Open({ by: "ada" })
      expect(handle.can.Open()).toBe(false)
      // Open has a Lock transition, but its guard refuses ada.
      expect(handle.can.Lock()).toBe(false)
      handle.send.Close()
      handle.send.Lock()
      expect(handle.can.Open()).toBe(false)
      // Notified only when the answer changes.
      expect(seen).toEqual([false, true, false])
    }).pipe(Effect.scoped),
)

const counter = valueMachine({
  name: "counter",
  schema: Schema.Struct({ count: Schema.Number, step: Schema.Number }),
  initial: { count: 0, step: 2 },
  events: { Increment: {}, SetStep: { step: Schema.Number } },
  on: {
    Increment: (value) => ({ ...value, count: value.count + value.step }),
    SetStep: (value, { step }) => ({ ...value, step }),
  },
})

it.effect(
  "a value machine's select and project read the value; its Event holds the constructors",
  () =>
    Effect.gen(function* () {
      const handle = yield* Actor.make(counter)
      const count = handle.select((value) => value.count)
      const projected = handle.project()
      handle.send.Increment()
      expect(count()).toBe(2)
      expect(projected().step).toBe(2)
      expect(handle.state()).toEqual({
        _tag: "Idle",
        value: { count: 2, step: 2 },
      })
      const { states } = yield* simulate(counter, [
        counter.Event.SetStep({ step: 5 }),
        counter.Event.Increment,
      ])
      expect(states.map((state) => state.value.count)).toEqual([0, 0, 5])
    }).pipe(Effect.scoped),
)

it.effect(
  "a value machine that is only its task has no schema or initial",
  () =>
    Effect.gen(function* () {
      const ping = valueMachine({
        name: "ping",
        task: { run: () => Effect.succeed("pong") },
      })
      const handle = yield* Actor.make(ping)
      handle.run()
      yield* Effect.yieldNow
      expect(handle.result()).toBe("pong")
    }).pipe(Effect.scoped),
)

it.effect(
  "a task that returns nothing, without onSuccess, sends no event",
  () =>
    Effect.gen(function* () {
      const ran: Array<string> = []
      const S = State({ Idle: {}, Leaving: {} })
      const E = Event({ Leave: {} })
      const leave = Machine.make({
        name: "leave",
        state: S,
        event: E,
        initial: S.Idle,
      })
        .on(S.Idle, E.Leave, () => S.Leaving)
        .task(S.Leaving, () => Effect.sync(() => void ran.push("navigated")))
      const handle = yield* Actor.make(leave)
      handle.send.Leave()
      yield* Effect.yieldNow
      expect(ran).toEqual(["navigated"])
      expect(handle.state()._tag).toBe("Leaving")
    }).pipe(Effect.scoped),
)

it.effect("simulate and check start from any state, or from the input", () =>
  Effect.gen(function* () {
    const { states } = yield* simulate(door, [DoorEvent.Close], {
      from: DoorState.Open({ by: "ada" }),
    })
    expect(states.map((state) => state._tag)).toEqual(["Open", "Closed"])
    const started = Machine.make({
      name: "started",
      state: DoorState,
      event: DoorEvent,
      initial: (open: boolean) =>
        open ? DoorState.Open({ by: "input" }) : DoorState.Closed,
    }).on(DoorState.Open, DoorEvent.Close, () => DoorState.Closed)
    // From the input, the first state is Open; from `from`, it is Locked: neither is ever Closed then Open.
    const failed = yield* Effect.flip(
      check(started, (state) => state._tag !== "Closed", { input: true }),
    )
    expect(failed.message).toContain("Close")
    yield* check(started, (state) => state._tag === "Locked", {
      from: DoorState.Locked,
    })
  }),
)

it.effect("a scene settles while a state's timeout is pending", () =>
  Effect.gen(function* () {
    const S = State({ Idle: {}, Waiting: {} })
    const E = Event({ Wait: {}, Expired: {} })
    const waiter = Machine.make({
      name: "waiter",
      state: S,
      event: E,
      initial: S.Idle,
    })
      .on(S.Idle, E.Wait, () => S.Waiting)
      .on(S.Waiting, E.Expired, () => S.Idle)
      .timeout(S.Waiting, { duration: "1 hour", event: E.Expired })
    const Waiter = component(() =>
      Effect.gen(function* () {
        const handle = yield* useMachine(waiter)
        return h.button(
          { onClick: () => handle.send.Wait() },
          () => handle.state()._tag,
        )
      }),
    )
    const scene = yield* Scene.make(Waiter())
    yield* scene.click(role("button"))
    yield* scene.expect(role("button")).toHaveText("Waiting")
    yield* scene.advance("1 hour")
    yield* scene.expect(role("button")).toHaveText("Idle")
  }).pipe(Effect.scoped),
)

const LoginState = State({
  Out: {},
  In: { user: Schema.String, password: Schema.Redacted(Schema.String) },
})
const LoginEvent = Event({
  SignIn: { user: Schema.String, password: Schema.Redacted(Schema.String) },
})
const login = Machine.make({
  name: "login",
  state: LoginState,
  event: LoginEvent,
  initial: LoginState.Out,
}).on(LoginState.Out, LoginEvent.SignIn, ({ event }) =>
  LoginState.In({ user: event.user, password: event.password }),
)

it.effect(
  "Redacted fields are recorded and shown to agents as <redacted>",
  () =>
    Effect.gen(function* () {
      const log = yield* EventLog
      const tools = new Map<string, WebMcp.ModelContextTool>()
      const modelContext: WebMcp.ModelContext = {
        registerTool: (tool) => {
          tools.set(tool.name, tool)
          return Promise.resolve(undefined)
        },
      }
      const handle = yield* Actor.make(login).pipe(
        Effect.provide(WebMcp.layerFor(modelContext)),
      )
      handle.send.SignIn({
        user: "ada",
        password: Redacted.make("hunter2"),
      })
      const recorded = text(log.entries())
      expect(recorded).not.toContain("hunter2")
      expect(recorded).toContain("<redacted>")
      const shown = yield* Effect.promise(() =>
        tools.get("login.state")!.execute({}),
      )
      expect(text(shown)).not.toContain("hunter2")
      expect(text(shown)).toContain("<redacted>")
    }).pipe(Effect.scoped, Effect.provide(EventLog.layer())),
)
