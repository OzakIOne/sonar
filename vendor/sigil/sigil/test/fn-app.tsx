import { Context, Effect, Layer, Ref, Schema } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { h } from "sigil/dom"
import { For } from "sigil/render"
import { ServerFn, ServerFnError } from "sigil/fn"
import { useMachine, valueMachine } from "sigil/machine"
import { Route } from "sigil/router"
import { Live, serverFns } from "sigil/server"

/** The app of `fn.test.tsx` and `fn-form.test.ts`: server functions, their handlers and a page. */

export const key = Route.keys<{ readonly notes: void }>()

export const Note = Schema.Struct({ id: Schema.Number, title: Schema.String })

export class TitleTaken extends Schema.TaggedError<TitleTaken>()("TitleTaken", {
  title: Schema.String,
}) {}

// Shared by the server and the browser: the calls and their Schemas.
export const listNotes = ServerFn.make("listNotes", {
  payload: {},
  success: Schema.Array(Note),
})
export const addNote = ServerFn.make("addNote", {
  payload: { title: Schema.NonEmptyString },
  success: Note,
  error: TitleTaken,
})

/** The server's database, and how often each handler ran. */
export class Db extends Context.Service<
  Db,
  {
    readonly notes: Ref.Ref<ReadonlyArray<typeof Note.Type>>
    readonly lists: Ref.Ref<number>
  }
>()("test/fn/Db") {
  static readonly layer = Layer.effect(
    Db,
    Effect.gen(function* () {
      return Db.of({
        notes: yield* Ref.make<ReadonlyArray<typeof Note.Type>>([
          { id: 1, title: "one" },
        ]),
        lists: yield* Ref.make(0),
      })
    }),
  )
}

export const implementations = [
  listNotes.implement(() =>
    Effect.gen(function* () {
      const db = yield* Db
      yield* Ref.update(db.lists, (n) => n + 1)
      return yield* Ref.get(db.notes)
    }),
  ),
  addNote.implement(({ title }) =>
    Effect.gen(function* () {
      const db = yield* Db
      const reactivity = yield* Reactivity.Reactivity
      const notes = yield* Ref.get(db.notes)
      if (notes.some((note) => note.title === title))
        return yield* new TitleTaken({ title })
      const note = { id: notes.length + 1, title }
      yield* reactivity.mutation(
        [key("notes")],
        Ref.set(db.notes, [...notes, note]),
      )
      return note
    }),
  ),
] as const

const adder = valueMachine({
  name: "add-note",
  task: {
    input: addNote.payload,
    success: Note,
    error: Schema.Union([TitleTaken, ServerFnError]),
    run: ({ input }) => addNote(input),
  },
})

const rootRoute = Route.root()
const listRoute = Route.make(rootRoute, {
  path: "notes",
  loader: () => listNotes({}),
  schema: Schema.Array(Note),
  reactivityKeys: () => [key("notes")],
})

const pages = [
  Route.page(listRoute, (list) =>
    Effect.gen(function* () {
      const add = yield* useMachine(adder)
      return h.section(
        h.ul(For({ each: list.data, children: (note) => h.li(note.title) })),
        h.form(
          { ...addNote.form((input) => add.run(input)) },
          h.label({ for: "title" }, "Title"),
          h.input({ id: "title", name: "title" }),
          h.button({ type: "submit" }, "Add"),
        ),
        h.p(() => {
          const error = add.error()
          return error === undefined ? "" : `Failed: ${error._tag}`
        }),
      )
    }),
  ),
] as const
export const options = { root: rootRoute, pages }

/** The server, as a web handler; the services stay alive for the test. */
export const makeServer = Effect.gen(function* () {
  const services = yield* Layer.build(
    Layer.mergeAll(Db.layer, Live.layer({ retry: 20 })),
  )
  const web = HttpRouter.toWebHandler(
    serverFns(implementations, options).pipe(
      Layer.provideMerge(Layer.succeedContext(services)),
    ),
    { disableLogger: true },
  )
  yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()))
  const requests: Array<string> = []
  const fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(
      new URL(String(input), "http://app.local"),
      init,
    )
    requests.push(`${request.method} ${new URL(request.url).pathname}`)
    return web.handler(request)
  }
  return {
    db: Context.get(services, Db),
    live: Context.get(services, Live),
    requests,
    fetch,
    client: Layer.mergeAll(
      FetchHttpClient.layer,
      Layer.succeed(FetchHttpClient.Fetch, fetch as typeof globalThis.fetch),
    ),
  }
})
