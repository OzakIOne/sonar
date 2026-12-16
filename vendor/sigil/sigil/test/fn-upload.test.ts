import { it } from "@effect/vitest"
import {
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Ref,
  Schema,
  Stream,
} from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { expect } from "vitest"
import { h } from "sigil/dom"
import { ServerFn, ServerFnError } from "sigil/fn"
import { origin } from "sigil/live"
import { useMachine, valueMachine } from "sigil/machine"
import { For } from "sigil/render"
import { Route, Router, RouterView } from "sigil/router"
import { Live, serverFns } from "sigil/server"
import { label, role, Scene, text } from "sigil/test"

/**
 * A payload with a `Schema.File` field is an upload: the browser's call and
 * the form without JavaScript both post `multipart/form-data`, and the
 * handler gets each `File` (name, type, bytes). The call is still single
 * flight: its answer carries the page's new data.
 */

const key = Route.keys<{ readonly photos: void }>()

const Photo = Schema.Struct({
  id: Schema.Number,
  caption: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.String,
})

class TooBig extends Schema.TaggedError<TooBig>()("TooBig", {
  size: Schema.Number,
}) {}

const listPhotos = ServerFn.make("listPhotos", {
  payload: {},
  success: Schema.Array(Photo),
})
const uploadPhoto = ServerFn.make("uploadPhoto", {
  payload: {
    caption: Schema.NonEmptyString,
    photo: Schema.File,
    extras: Schema.Array(Schema.File),
    rotate: Schema.Boolean,
  },
  success: Photo,
  error: TooBig,
})

class Photos extends Context.Service<
  Photos,
  Ref.Ref<ReadonlyArray<typeof Photo.Type>>
>()("test/fn-upload/Photos") {
  static readonly layer = Layer.effect(
    Photos,
    Ref.make<ReadonlyArray<typeof Photo.Type>>([]),
  )
}

/** What the handler received: each file's bytes read back as text. */
const received: Array<{
  readonly caption: string
  readonly rotate: boolean
  readonly files: ReadonlyArray<string>
}> = []

const implementations = [
  listPhotos.implement(() => Photos.use(Ref.get)),
  uploadPhoto.implement(({ caption, photo, extras, rotate }) =>
    Effect.gen(function* () {
      if (photo.size > 16) return yield* new TooBig({ size: photo.size })
      const files = yield* Effect.forEach([photo, ...extras], (file) =>
        Effect.promise(() => file.text()).pipe(
          Effect.map((text) => `${file.name}|${file.type}|${text}`),
        ),
      )
      received.push({ caption, rotate, files })
      const photos = yield* Photos
      const all = yield* Ref.get(photos)
      const added = {
        id: all.length + 1,
        caption,
        name: photo.name,
        type: photo.type,
        bytes: files[0]!.split("|")[2]!,
      }
      const reactivity = yield* Reactivity.Reactivity
      yield* reactivity.mutation(
        [key("photos")],
        Ref.set(photos, [...all, added]),
      )
      return added
    }),
  ),
] as const

const uploader = valueMachine({
  name: "upload-photo",
  task: {
    input: uploadPhoto.payload,
    success: Photo,
    error: Schema.Union([TooBig, ServerFnError]),
    run: ({ input }) => uploadPhoto(input),
  },
})

const rootRoute = Route.root()
const photosRoute = Route.make(rootRoute, {
  path: "photos",
  loader: () => listPhotos({}),
  schema: Schema.Array(Photo),
  reactivityKeys: () => [key("photos")],
})
const options = {
  root: rootRoute,
  pages: [
    Route.page(photosRoute, (photos) =>
      Effect.gen(function* () {
        const upload = yield* useMachine(uploader)
        return h.section(
          h.ul(
            For({
              each: photos.data,
              children: (photo) =>
                h.li(`${photo.caption}: ${photo.name} ${photo.bytes}`),
            }),
          ),
          h.form(
            { ...uploadPhoto.form((input) => upload.run(input)) },
            h.label({ for: "caption" }, "Caption"),
            h.input({ id: "caption", name: "caption" }),
            h.label({ for: "photo" }, "Photo"),
            h.input({ id: "photo", type: "file", name: "photo" }),
            h.label({ for: "extras" }, "Extras"),
            h.input({
              id: "extras",
              type: "file",
              name: "extras",
              multiple: true,
            }),
            h.button({ type: "submit" }, "Upload"),
          ),
          h.p(() => {
            const error = upload.error()
            return error === undefined ? "" : `Failed: ${error._tag}`
          }),
        )
      }),
    ),
  ],
} as const

const makeServer = Effect.gen(function* () {
  received.length = 0
  const services = yield* Layer.build(
    Layer.mergeAll(Photos.layer, Live.layer({ retry: 20 })),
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
    requests.push(
      `${request.method} ${new URL(request.url).pathname} ${request.headers.get("content-type")?.split(";")[0]}`,
    )
    return web.handler(request)
  }
  return {
    live: Context.get(services, Live),
    requests,
    fetch,
    client: Layer.mergeAll(
      FetchHttpClient.layer,
      Layer.succeed(FetchHttpClient.Fetch, fetch as typeof globalThis.fetch),
    ),
  }
})

const browser = (server: Effect.Success<typeof makeServer>) =>
  Scene.make(RouterView(), {
    url: "/photos",
    layers: [server.client, ServerFn.layerClient, Router.layer(options)],
  })

const file = (name: string, body: string, type = "image/png") =>
  new File([body], name, { type })

it.effect(
  "a form with a file field: scene.upload, then the machine's task posts multipart; the answer carries the page's new data",
  () =>
    Effect.gen(function* () {
      const server = yield* makeServer
      const echoes = yield* server.live.events(undefined).pipe(
        Stream.filter((event) => event.includes("event: invalidate")),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped,
      )
      const scene = yield* browser(server)
      server.requests.length = 0
      yield* scene.type(label("Caption"), "cat")
      yield* scene.upload(label("Photo"), [file("cat.png", "meow")])
      yield* scene.upload(label("Extras"), [
        file("a.txt", "A", "text/plain"),
        file("b.txt", "B", "text/plain"),
      ])
      yield* scene.click(role("button", { name: "Upload" }))
      yield* scene.expect(role("listitem")).toHaveText("cat: cat.png meow")
      // One request, multipart, to the function's own path: no loader ran again.
      expect(server.requests).toEqual([
        "POST /_sigil/fn/uploadPhoto multipart/form-data",
      ])
      expect(received).toEqual([
        {
          caption: "cat",
          rotate: false,
          files: [
            "cat.png|image/png|meow",
            "a.txt|text/plain|A",
            "b.txt|text/plain|B",
          ],
        },
      ])
      // The live channel tells other pages, marked as this page's.
      const [echo] = yield* Fiber.join(echoes)
      expect(echo).toContain(`"origin":"${origin()}"`)
    }).pipe(Effect.scoped),
)

it.effect("an upload's typed failure reaches the task with its Schema", () =>
  Effect.gen(function* () {
    const server = yield* makeServer
    const scene = yield* browser(server)
    yield* scene.type(label("Caption"), "big")
    yield* scene.upload(label("Photo"), [file("big.png", "x".repeat(40))])
    yield* scene.click(role("button", { name: "Upload" }))
    yield* scene.expect(text(/^Failed/)).toHaveText("Failed: TooBig")
    expect(received).toEqual([])
  }).pipe(Effect.scoped),
)

it.effect(
  "without JavaScript, the form posts multipart/form-data: decoded with the same Schema, then 303",
  () =>
    Effect.gen(function* () {
      const server = yield* makeServer
      const scene = yield* browser(server)
      yield* scene.type(label("Caption"), "dog")
      yield* scene.upload(label("Photo"), [file("dog.png", "woof")])
      const form = document.querySelector("form")!
      // What the browser does without JavaScript: the form's own enctype, action and fields.
      expect(form.getAttribute("enctype")).toBe("multipart/form-data")
      const posted = yield* Effect.promise(() =>
        server.fetch(form.getAttribute("action")!, {
          method: form.getAttribute("method")!,
          body: new FormData(form),
        }),
      )
      expect(posted.status).toBe(303)
      expect(server.requests.at(-1)).toBe(
        "POST /_sigil/fn/uploadPhoto multipart/form-data",
      )
      expect(received).toEqual([
        { caption: "dog", rotate: false, files: ["dog.png|image/png|woof"] },
      ])
      // A file input left empty posts no file: the payload refuses it, 400.
      const empty = new FormData()
      empty.append("caption", "none")
      empty.append("photo", new File([], ""))
      const refused = yield* Effect.promise(() =>
        server.fetch("/_sigil/fn/uploadPhoto", { method: "POST", body: empty }),
      )
      expect(refused.status).toBe(400)
      expect(received).toHaveLength(1)
    }).pipe(Effect.scoped),
)

it.effect(
  "called outside a page, an upload's invalidated keys reload what reads them",
  () =>
    Effect.gen(function* () {
      const server = yield* makeServer
      const invalidated: Array<string> = []
      const photo = yield* Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity
        reactivity.registerUnsafe([key("photos")], () =>
          invalidated.push("photos"),
        )
        return yield* uploadPhoto({
          caption: "owl",
          photo: file("owl.png", "hoot"),
          extras: [],
          rotate: true,
        })
      }).pipe(
        Effect.provide(
          ServerFn.layerClient.pipe(
            Layer.provideMerge(Layer.mergeAll(Reactivity.layer, server.client)),
          ),
        ),
      )
      expect(photo).toEqual({
        id: 1,
        caption: "owl",
        name: "owl.png",
        type: "image/png",
        bytes: "hoot",
      })
      expect(received).toEqual([
        { caption: "owl", rotate: true, files: ["owl.png|image/png|hoot"] },
      ])
      expect(invalidated).toEqual(["photos"])
    }).pipe(Effect.scoped),
)

it.effect("an upload the server does not answer is a ServerFnError", () =>
  Effect.gen(function* () {
    const failing = Layer.mergeAll(
      FetchHttpClient.layer,
      Layer.succeed(FetchHttpClient.Fetch, (() =>
        Promise.resolve(
          new Response("down", { status: 502 }),
        )) as unknown as typeof globalThis.fetch),
    )
    const exit = yield* Effect.exit(
      uploadPhoto({
        caption: "x",
        photo: file("x.png", "x"),
        extras: [],
        rotate: false,
      }),
    ).pipe(
      Effect.provide(
        ServerFn.layerClient.pipe(
          Layer.provideMerge(Layer.mergeAll(failing, Reactivity.layer)),
        ),
      ),
    )
    expect(Exit.isFailure(exit) && String(exit.cause)).toContain(
      "ServerFnError",
    )
  }).pipe(Effect.scoped),
)

it("a form or button without a file field stays URL-encoded", () => {
  expect(listPhotos.form(() => {}).enctype).toBe(
    "application/x-www-form-urlencoded",
  )
  expect(uploadPhoto.button(() => {}).formenctype).toBe("multipart/form-data")
})
