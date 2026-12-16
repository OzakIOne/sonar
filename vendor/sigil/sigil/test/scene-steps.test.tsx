import { it } from "@effect/vitest"
import { Clock, Effect, Schema } from "effect"
import { describe, expect } from "vitest"
import { component, For } from "sigil/render"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { Query, QueryClient } from "sigil/query"
import { HostEffects } from "sigil/render"
import { Link, Outlet, Route, Router, RouterView } from "sigil/router"
import { label, role, Scene, text } from "sigil/test"

/**
 * What a scene does beyond clicks and keys: hover, double-click, file
 * picks, looking mid-navigation, the roles and texts a user reads, absent
 * elements, query lookups, keys the page handles, and what a step cost.
 */

describe("pointer and files", () => {
  it.effect(
    "hover enters the element and its ancestors, and leaves the one before",
    () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const Boxes = component(() => (
          <div
            onMouseEnter={() => void log.push("outer enter")}
            onMouseLeave={() => void log.push("outer leave")}
          >
            <button
              onPointerEnter={() => void log.push("one enter")}
              onMouseLeave={() => void log.push("one leave")}
            >
              One
            </button>
            <button onMouseEnter={() => void log.push("two enter")}>Two</button>
          </div>
        ))
        const scene = yield* Scene.make(Boxes())
        yield* scene.hover(role("button", { name: "One" }))
        expect(log).toEqual(["outer enter", "one enter"])
        yield* scene.hover(role("button", { name: "Two" }))
        expect(log).toEqual([
          "outer enter",
          "one enter",
          "one leave",
          "two enter",
        ])
      }).pipe(Effect.scoped),
  )

  it.effect(
    "hovering a link preloads its page, so the click shows it at once",
    () =>
      Effect.gen(function* () {
        let loads = 0
        const root = Route.root()
        const home = Route.make(root, { path: "/" })
        const report = Route.make(root, {
          path: "report",
          loader: () =>
            Effect.sleep("1 second").pipe(
              Effect.andThen(Effect.sync(() => ++loads)),
            ),
        })
        const pages = [
          Route.page(root, () => (
            <main>
              <Link to={report}>Report</Link>
              <Outlet />
            </main>
          )),
          Route.page(home, () => <h1>Home</h1>),
          Route.page(report, (match) => (
            <h1>{() => `Report ${match.data()}`}</h1>
          )),
        ]
        const scene = yield* Scene.make(RouterView(), {
          layers: [Router.layer({ root, pages })],
        })
        yield* scene.hover(role("link", { name: "Report" }))
        // The preload waits `preloadDelay`, a timer nothing waits for.
        yield* scene.advance("50 millis")
        yield* scene.advance("1 second")
        expect(loads).toBe(1)
        const start = yield* Clock.currentTimeMillis
        yield* scene.click(role("link", { name: "Report" }))
        yield* scene.expect(role("heading")).toHaveText("Report 1")
        expect(loads).toBe(1)
        expect(yield* Clock.currentTimeMillis).toBe(start)
      }).pipe(Effect.scoped),
  )

  it.effect("dblclick clicks twice, then double-clicks", () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const Title = component(() => (
        <span
          onClick={(event) => void log.push(`click ${event.detail}`)}
          onDblClick={() => void log.push("dblclick")}
        >
          Rename me
        </span>
      ))
      const scene = yield* Scene.make(Title())
      yield* scene.dblclick(text("Rename me"))
      expect(log).toEqual(["click 1", "click 2", "dblclick"])
    }).pipe(Effect.scoped),
  )

  it.effect("upload picks files in a file input, then input and change", () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const names = (event: { readonly target: EventTarget | null }) =>
        Array.from(
          (event.target as HTMLInputElement).files ?? [],
          (file) => file.name,
        ).join(",")
      const Uploads = component(() => (
        <form>
          <label for="one">Avatar</label>
          <input
            id="one"
            type="file"
            onInput={(event) => void log.push(`input ${names(event)}`)}
            onChange={(event) => void log.push(`change ${names(event)}`)}
          />
          <label for="many">Photos</label>
          <input
            id="many"
            type="file"
            multiple
            onChange={(event) => void log.push(`change ${names(event)}`)}
          />
          <label for="title">Title</label>
          <input id="title" />
        </form>
      ))
      const scene = yield* Scene.make(Uploads())
      const file = (name: string) =>
        new File(["hi"], name, { type: "image/png" })
      yield* scene.upload(label("Avatar"), [file("me.png")])
      expect(log).toEqual(["input me.png", "change me.png"])
      yield* scene.upload(label("Photos"), [file("a.png"), file("b.png")])
      expect(log.at(-1)).toBe("change a.png,b.png")
      const many = yield* Effect.flip(
        scene.upload(label("Avatar"), [file("a.png"), file("b.png")]),
      )
      expect(many.message).toContain("takes one file")
      const notFile = yield* Effect.flip(
        scene.upload(label("Title"), [file("a.png")]),
      )
      expect(notFile.message).toContain('is not an <input type="file">')
    }).pipe(Effect.scoped),
  )
})

describe("looking mid-navigation", () => {
  const root = Route.root()
  const home = Route.make(root, { path: "/" })
  const slow = Route.make(root, {
    path: "slow",
    loader: () => Effect.as(Effect.sleep("5 seconds"), "loaded after 5 s"),
    pendingComponent: () => <p>Loading the page…</p>,
  })
  const Shell = component(() =>
    Effect.gen(function* () {
      const router = yield* Router
      return (
        <main>
          <p>{() => (router.pending() ? "Navigating" : "Idle")}</p>
          <Outlet />
        </main>
      )
    }),
  )
  const pages = [
    Route.page(root, () => Shell()),
    Route.page(home, () => <h1>Home</h1>),
    Route.page(slow, (match) => <h1>{match.data}</h1>),
  ]

  it.effect(
    'until: "pending" ends the step with the navigation pending, until settle',
    () =>
      Effect.gen(function* () {
        const scene = yield* Scene.make(RouterView(), {
          layers: [Router.layer({ root, pages })],
        })
        yield* scene.navigate("/slow", { until: "pending" })
        yield* scene.expect(text("Navigating")).toBeVisible
        // The old page stays until `pendingMs`; assertions do not move time either.
        yield* scene.expect(role("heading")).toHaveText("Home")
        expect(yield* Clock.currentTimeMillis).toBe(0)
        yield* scene.advance("1 second")
        yield* scene.expect(text("Loading the page…")).toBeVisible
        expect(yield* Clock.currentTimeMillis).toBe(1000)
        yield* scene.settle
        yield* scene.expect(role("heading")).toHaveText("loaded after 5 s")
        yield* scene.expect(text("Idle")).toBeVisible
        expect(yield* Clock.currentTimeMillis).toBe(5000)
        // Time moves again: the next navigation settles as usual.
        yield* scene.navigate("/")
        yield* scene.navigate("/slow")
        yield* scene.expect(text("Idle")).toBeVisible
      }).pipe(Effect.scoped),
  )
})

describe("what a user reads", () => {
  it.effect("headings by level", () =>
    Effect.gen(function* () {
      const Page = component(() => (
        <div>
          <h1>Sigil</h1>
          <h2>Install</h2>
          <div role="heading" aria-level="2">
            Use
          </div>
          <h3>Details</h3>
        </div>
      ))
      const scene = yield* Scene.make(Page())
      yield* scene
        .expect(role("heading", { level: 2 }))
        .toHaveTexts(["Install", "Use"])
      yield* scene.expect(role("heading", { level: 1 })).toHaveText("Sigil")
      const error = yield* Effect.flip(
        scene.click(role("heading", { level: 4 })),
      )
      expect(error.message).toContain(
        'role("heading", { level: 4 }) matched no element',
      )
      expect(error.message).toContain(
        '<h3> role=heading level=3 name="Details"',
      )
    }).pipe(Effect.scoped),
  )

  it.effect("an output is a status named by its label, not its text", () =>
    Effect.gen(function* () {
      const Cart = component(() => (
        <form>
          <label for="total">Total</label>
          <output id="total">42 €</output>
          <output aria-label="Saved">just now</output>
          <output>3 items</output>
        </form>
      ))
      const scene = yield* Scene.make(Cart())
      yield* scene.expect(role("status", { name: "Total" })).toHaveText("42 €")
      yield* scene
        .expect(role("status", { name: "Saved" }))
        .toHaveText("just now")
      yield* scene.expect(role("status", { name: "42 €" })).toBeAbsent
      // Without a label it has no name: a status is not named by its content.
      yield* scene.expect(role("status", { name: "3 items" })).toBeAbsent
      yield* scene.expect(role("status", { name: "" })).toHaveText("3 items")
    }).pipe(Effect.scoped),
  )

  it.effect(
    "a header, footer or aside is a landmark only outside sectioning content",
    () =>
      Effect.gen(function* () {
        const Page = component(() => (
          <div>
            <header>Site</header>
            <main>
              <header>Main header</header>
              <aside>Related</aside>
              <article>
                <header>Post title</header>
                <aside>Note</aside>
                <aside aria-label="Sources">Links</aside>
                <footer>by alice</footer>
              </article>
            </main>
            <footer>© sigil</footer>
            <hr />
            <dl>
              <dt>Term</dt>
              <dd>Meaning</dd>
            </dl>
          </div>
        ))
        const scene = yield* Scene.make(Page())
        yield* scene.expect(role("banner")).toHaveText("Site")
        yield* scene.expect(role("contentinfo")).toHaveText("© sigil")
        yield* scene
          .expect(role("complementary"))
          .toHaveTexts(["Related", "Links"])
        yield* scene
          .expect(role("complementary", { name: "Sources" }))
          .toHaveText("Links")
        yield* scene.expect(role("separator")).toBeVisible
        yield* scene.expect(role("term")).toHaveText("Term")
        yield* scene.expect(role("definition")).toHaveText("Meaning")
      }).pipe(Effect.scoped),
  )

  it.effect(
    "text reads as innerText: block-like elements apart, inline ones joined",
    () =>
      Effect.gen(function* () {
        const Story = component(() => (
          <article>
            <span>99</span>
            <div>
              <a href="/s">Sigil ships</a> <small>(sigil.dev)</small>
            </div>
            <div>
              by <b>ali</b>ce
            </div>
            <p>
              line one
              <br />
              line two
            </p>
          </article>
        ))
        const scene = yield* Scene.make(Story())
        yield* scene
          .expect(role("article"))
          .toHaveText("99 Sigil ships (sigil.dev) by alice line one line two")
        yield* scene.expect(text("by alice")).toHaveText("by alice")
        yield* scene.expect(
          text("99 Sigil ships (sigil.dev) by alice line one line two"),
        ).toBeVisible
      }).pipe(Effect.scoped),
  )
})

describe("absent and hidden", () => {
  const Toggle = component(() =>
    Effect.gen(function* () {
      const Mode = State({ Shown: {}, Hidden: {}, Gone: {} })
      const Do = Event({ Hide: {}, Remove: {} })
      const mode = yield* useMachine(
        Machine.make({
          name: "toggle",
          state: Mode,
          event: Do,
          initial: Mode.Shown,
        })
          .on(Mode.Shown, Do.Hide, () => Mode.Hidden)
          .on(Mode.Hidden, Do.Remove, () => Mode.Gone),
      )
      const tag = mode.select((state) => state._tag)
      return (
        <div>
          <button onClick={() => mode.send.Hide()}>Hide</button>
          <button onClick={() => mode.send.Remove()}>Remove</button>
          {() =>
            tag() === "Gone" ? null : (
              <p hidden={() => tag() === "Hidden"}>Saved</p>
            )
          }
        </div>
      )
    }),
  )

  it.effect(
    "toBeHidden needs a hidden element; toBeAbsent needs none at all",
    () =>
      Effect.gen(function* () {
        const scene = yield* Scene.make(Toggle())
        const saved = text("Saved")
        const absent = yield* Effect.flip(scene.expect(saved).toBeAbsent)
        expect(absent.message).toBe(
          'text("Saved") is in the page:\n  - <p> role=paragraph text="Saved"',
        )
        yield* scene.click(role("button", { name: "Hide" }))
        yield* scene.expect(saved).toBeHidden
        yield* Effect.flip(scene.expect(saved).toBeAbsent)
        yield* scene.click(role("button", { name: "Remove" }))
        yield* scene.expect(saved).toBeAbsent
        const hidden = yield* Effect.flip(scene.expect(saved).toBeHidden)
        expect(hidden.message).toBe(
          'text("Saved") matched no element, shown or hidden: an element that is gone is toBeAbsent',
        )
      }).pipe(Effect.scoped),
  )
})

describe("work a scene waits for", () => {
  const greeting = Query.make({
    name: "greeting",
    arg: Schema.String,
    lookup: (name: string) =>
      Effect.as(Effect.sleep("3 seconds"), `Hello ${name}`),
  })
  const Greeting = component(() =>
    Effect.gen(function* () {
      const result = yield* greeting.use(() => "ada")
      return (
        <p>
          {() => {
            const current = result()
            return current._tag === "Success" ? current.value : "…"
          }}
        </p>
      )
    }),
  )

  it.effect("a query lookup in flight", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Greeting(), {
        layers: [QueryClient.layer],
      })
      yield* scene.expect(text("Hello ada")).toBeVisible
      expect(yield* Clock.currentTimeMillis).toBe(3000)
    }).pipe(Effect.scoped),
  )
})

describe("what a step did", () => {
  it.effect("a key the page handles has its default prevented", () =>
    Effect.gen(function* () {
      const moves: Array<string> = []
      const Snake = component(() =>
        Effect.gen(function* () {
          const host = yield* HostEffects
          yield* host.keys((key) => {
            if (!key.key.startsWith("Arrow")) return false
            moves.push(key.key)
            return true
          })
          return <p>Snake</p>
        }),
      )
      const scene = yield* Scene.make(Snake())
      const up = yield* scene.press("ArrowUp")
      expect(up.defaultPrevented).toBe(true)
      expect(moves).toEqual(["ArrowUp"])
      const other = yield* scene.press("a")
      expect(other.defaultPrevented).toBe(false)
    }).pipe(Effect.scoped),
  )

  it.effect("a click whose listener prevents the default says so", () =>
    Effect.gen(function* () {
      const Links = component(() => (
        <nav>
          <a href="/a" onClick={(event) => event.preventDefault()}>
            Handled
          </a>
          <button>Plain</button>
        </nav>
      ))
      const scene = yield* Scene.make(Links())
      const handled = yield* scene.click(role("link", { name: "Handled" }))
      expect(handled.defaultPrevented).toBe(true)
      const plain = yield* scene.click(role("button", { name: "Plain" }))
      expect(plain.defaultPrevented).toBe(false)
    }).pipe(Effect.scoped),
  )

  const Counting = State({
    Counting: { count: Schema.Number, label: Schema.String },
  })
  const Count = Event({ Increment: {} })
  const counter = Machine.make({
    name: "counter",
    state: Counting,
    event: Count,
    initial: Counting.Counting({ count: 0, label: "clicks" }),
  }).on(Counting.Counting, Count.Increment, ({ state }) =>
    Counting.Counting({ ...state, count: state.count + 1 }),
  )
  const rows = ["a", "b", "c", "d", "e", "f", "g", "h"]
  const Counter = component(() =>
    Effect.gen(function* () {
      const handle = yield* useMachine(counter)
      const count = handle.select((state) => state.count)
      return (
        <div>
          <button onClick={() => handle.send.Increment()}>Add</button>
          <p>{handle.select((state) => state.label)}</p>
          <output>{count}</output>
          <ul>
            <For each={() => rows}>{(row) => <li>{row}</li>}</For>
          </ul>
        </div>
      )
    }),
  )

  it.effect("an increment writes one text and reruns three computations", () =>
    Effect.gen(function* () {
      const scene = yield* Scene.make(Counter())
      const step = yield* scene.click(role("button", { name: "Add" }))
      yield* scene.expect(role("status")).toHaveText("1")
      expect(step.writes).toBe(1)
      // Both `select`s (each reads the state) and the count's text binding;
      // the label's text and the list do not rerun.
      expect(step.computations).toBe(3)
    }).pipe(Effect.scoped),
  )
})

describe("server rendering", () => {
  const root = Route.root()
  const slow = Route.make(root, {
    path: "slow",
    loader: () => Effect.as(Effect.sleep("5 seconds"), "loaded after 5 s"),
    meta: () => ({ title: "Slow" }),
  })
  const pages = [
    Route.page(root, () => (
      <main>
        <Outlet />
      </main>
    )),
    Route.page(slow, (match) => <h1>{match.data}</h1>),
  ]

  it.effect("renderPage renders as the server would, under the TestClock", () =>
    Effect.gen(function* () {
      const page = yield* Scene.renderPage("/slow", { root, pages })
      expect(page.status).toBe(200)
      expect(page.head.title).toBe("Slow")
      expect(page.html).toContain("<h1>loaded after 5 s</h1>")
      expect(yield* Clock.currentTimeMillis).toBe(5000)
    }),
  )
})
