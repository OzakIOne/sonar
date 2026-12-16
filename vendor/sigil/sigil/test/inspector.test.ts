import { it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { expect } from "vitest"
import { Inspector, unwatched } from "sigil/devtools"
import { h } from "sigil/dom"
import { EventLog } from "sigil/log"
import { Actor, useMachine, valueMachine } from "sigil/machine"
import { component } from "sigil/render"
import { Route, Router, RouterView } from "sigil/router"
import { role, Scene } from "sigil/test"

/**
 * What an in-page devtools panel reads: the running actors with their
 * encoded state, and the router.
 */

const counter = valueMachine({
  name: "counter",
  schema: Schema.Number,
  initial: 0,
  events: { Add: {} },
  on: { Add: (n) => n + 1 },
})

it.effect(
  "lists the running actors in start order, with their live encoded state, until they stop",
  () =>
    Effect.gen(function* () {
      const context = yield* Layer.build(Inspector.layer)
      const inspector = Context.get(context, Inspector)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* Actor.make(counter)
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* Actor.make(counter)
              // Without an event log, the inspector counts the ids itself.
              expect(inspector.actors().map((actor) => actor.id)).toEqual([
                "counter#1",
                "counter#2",
              ])
            }),
          )
          expect(inspector.actors().map((actor) => actor.id)).toEqual([
            "counter#1",
          ])
          const [live] = inspector.actors()
          expect(live!.state()).toEqual({ _tag: "Idle", value: 0 })
          first.send.Add()
          expect(live!.state()).toEqual({ _tag: "Idle", value: 1 })
        }),
      ).pipe(Effect.provideContext(context))
      expect(inspector.actors()).toEqual([])
    }),
)

it.effect("takes the event log's ids for the actors it lists", () =>
  Effect.gen(function* () {
    const logged = yield* Layer.build(EventLog.layer())
    yield* Effect.scoped(
      Effect.gen(function* () {
        // Started outside the inspector: the log's counter#1.
        yield* Actor.make(counter).pipe(Effect.provideContext(logged))
        const context = yield* Layer.build(
          Inspector.layer.pipe(Layer.provide(Layer.succeedContext(logged))),
        )
        yield* Actor.make(counter).pipe(Effect.provideContext(context))
        expect(
          Context.get(context, Inspector)
            .actors()
            .map((actor) => actor.id),
        ).toEqual(["counter#2"])
      }),
    )
  }),
)

it.effect("lists no unwatched actor, and shows the router while it runs", () =>
  Effect.gen(function* () {
    const rootRoute = Route.root()
    const Counter = component(() =>
      Effect.gen(function* () {
        const count = yield* useMachine(counter)
        return h.button({ onClick: () => count.send.Add() }, "Add")
      }),
    )
    const Hidden = component(() =>
      Effect.gen(function* () {
        yield* useMachine(counter)
        return h.p("hidden")
      }),
    )
    const scene = yield* Scene.make(
      h.div(RouterView(), unwatched(Hidden()), Counter()),
      {
        url: "/",
        layers: [
          Inspector.layer,
          Router.layer({
            root: rootRoute,
            pages: [Route.page(rootRoute, () => h.main())],
          }),
        ],
      },
    )
    const inspector = yield* scene.run(Effect.service(Inspector))
    yield* scene.click(role("button", { name: "Add" }))
    // The unwatched one is neither listed nor recorded; the other has the log's id.
    expect(
      inspector.actors().map((actor) => [actor.id, actor.state()]),
    ).toEqual([["counter#1", { _tag: "Idle", value: 1 }]])
    const log = yield* scene.run(Effect.service(EventLog))
    expect(
      log
        .entries()
        .filter((entry) => entry.kind === "actor")
        .map((entry) => (entry.detail as { readonly actor: string }).actor),
    ).toEqual(["counter#1"])
    expect(inspector.router()?.location().pathname).toBe("/")
  }),
)
