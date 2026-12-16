import {
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  References,
  Scheduler,
  Scope,
  Supervisor,
} from "effect"
import { Reactivity } from "effect/reactivity"
import { render } from "../dom/host.ts"
import {
  type Busy,
  layer as hooksLayer,
  type Json,
  type Kind,
} from "../instrumentation/instrumentation.ts"
import type { Inspection } from "../machine/actor.ts"
import { type Entry, EventLog } from "../log/log.ts"
import type { HostEffects } from "../render/platform.ts"
import type { Child, ServicesOf } from "../render/view.ts"
import { History } from "../router/history.ts"
import { computationRuns } from "../signal/core.ts"
import {
  describe,
  isVisible,
  type Locator,
  matches,
  normalize,
  type TextMatch,
  textOf,
} from "./locator.ts"
import { counting, drain, fail, SceneError, testClock } from "./settle.ts"

export { SceneError } from "./settle.ts"

/**
 * A scene: the app rendered into happy-dom, in memory at a URL, with the
 * services the test gives it, driven by steps a user takes. Every step and
 * assertion settles first (and a step after it acts): it runs what is
 * scheduled, then, while the router, a machine's task or a query
 * lookup is still busy, moves the `TestClock` to the next timer, so a
 * slow loader or task finishes at unit speed. A defect, a typed failure
 * nobody handles, an error-level log (every `SIGIL_*` error report) or a
 * listener that throws fails the step that caused it, unless the step is
 * wrapped in `expectFailure`.
 */

/** Options of a step. */
export interface StepOptions {
  /**
   * Names (`useMachine`'s `name`) of machines whose task may still run when
   * the step ends: settling does not wait for it, until it ends or
   * `scene.settle` waits for everything.
   */
  readonly running?: ReadonlyArray<string>
  /**
   * `"pending"`: the step runs what is scheduled but does not move the
   * `TestClock`, so it ends with a navigation (a loader, a
   * query, a task) still pending, and the test can look at the pending UI.
   * Time stands still for the next steps and assertions too, until nothing
   * is busy or `scene.settle` (`scene.advance` still moves it by what it is
   * asked).
   */
  readonly until?: "pending"
}

/** What a step did, from its action to the end of its settling. */
export interface StepResult {
  /** DOM writes: the mutation records it caused (a text changed, an attribute set, nodes added or removed). */
  readonly writes: number
  /** Runs of computeds and watchers (each DOM binding is one): a fine-grained update reruns few. */
  readonly computations: number
  /** A listener called `preventDefault()` on the event the step dispatched (a key press's `keydown`, a click). */
  readonly defaultPrevented: boolean
}

export interface Expectation {
  /** The element's shown text matches (a string exactly, whitespace normalized), as `innerText` reads it. */
  readonly toHaveText: (match: TextMatch) => Effect.Effect<void, SceneError>
  /** The texts of every element the locator matches, in document order. */
  readonly toHaveTexts: (
    matches: ReadonlyArray<TextMatch>,
  ) => Effect.Effect<void, SceneError>
  readonly toBeVisible: Effect.Effect<void, SceneError>
  /**
   * Elements match, hidden ones included, and none is shown. A locator that
   * matches nothing fails it: an element that is gone is `toBeAbsent`.
   */
  readonly toBeHidden: Effect.Effect<void, SceneError>
  /** No element matches, shown or hidden: it is not in the page. */
  readonly toBeAbsent: Effect.Effect<void, SceneError>
  readonly toBeDisabled: Effect.Effect<void, SceneError>
  readonly toBeEnabled: Effect.Effect<void, SceneError>
  /** A form control's value. */
  readonly toHaveValue: (value: string) => Effect.Effect<void, SceneError>
  readonly toBeFocused: Effect.Effect<void, SceneError>
  /** An attribute's value; `null` for absent. */
  readonly toHaveAttribute: (
    name: string,
    value: string | null,
  ) => Effect.Effect<void, SceneError>
}

/** A step: an Effect that settles before and after it acts, and says what it did. */
export type Step = Effect.Effect<StepResult, SceneError>

export interface Scene<in R = never> {
  /** Where the app is rendered: what locators search. */
  readonly root: HTMLElement
  /** Pointer down, focus, pointer up and click on the one element `locator` matches; it must be shown and enabled. */
  readonly click: (locator: Locator, options?: StepOptions) => Step
  /** Two clicks, then `dblclick`. */
  readonly dblclick: (locator: Locator, options?: StepOptions) => Step
  /**
   * Moves the pointer onto the element: `pointerover`, `pointerenter`,
   * `mouseover`, `mouseenter` (on it and every ancestor it enters), then
   * `pointermove` and `mousemove`; the element hovered before gets the
   * `…out` and `…leave` events.
   */
  readonly hover: (locator: Locator, options?: StepOptions) => Step
  /** Focuses the field and types `text` in it, one key and `input` event per character, replacing what it held. */
  readonly type: (locator: Locator, text: string, options?: StepOptions) => Step
  /** Picks `files` in an `<input type="file">` (several need `multiple`), then dispatches `input` and `change`. */
  readonly upload: (
    locator: Locator,
    files: ReadonlyArray<File>,
    options?: StepOptions,
  ) => Step
  /**
   * Presses `key` (`"Enter"`, `"Escape"`, `"ArrowLeft"`, `"Shift+Tab"`) on
   * the element `locator` matches (focused first), else on the focused one.
   * Enter and Space activate a button or a link, Enter in a form's field
   * submits it, Tab moves the focus, unless a listener prevents it (the
   * result's `defaultPrevented`).
   */
  readonly press: (
    key: string,
    locator?: Locator,
    options?: StepOptions,
  ) => Step
  /** Picks the option of a `<select>` whose value or text is `option`. */
  readonly select: (
    locator: Locator,
    option: string,
    options?: StepOptions,
  ) => Step
  /** Goes to `href`, as the address bar would. */
  readonly navigate: (href: string, options?: StepOptions) => Step
  /** Moves the `TestClock` by `duration`, running the timers due, then settles. */
  readonly advance: (duration: Duration.Input, options?: StepOptions) => Step
  /** Waits until nothing is busy, tasks a step let run included, and lets time move again after `until: "pending"`. */
  readonly settle: Effect.Effect<void, SceneError>
  readonly expect: (locator: Locator) => Expectation
  /** The URL (`pathname`, search and hash) matches. */
  readonly expectUrl: (match: TextMatch) => Effect.Effect<void, SceneError>
  /**
   * The last event log entry of `kind` whose name matches and whose detail
   * holds `detail` (a deep partial match).
   */
  readonly expectLog: (
    kind: Kind,
    match?: { readonly name?: TextMatch; readonly detail?: Json },
  ) => Effect.Effect<Entry, SceneError>
  /**
   * Runs `step` expecting a failure whose report matches `match` (its
   * `SIGIL_*` code, a defect's message): the step fails when none happens,
   * and on any other.
   */
  readonly expectFailure: (
    match: TextMatch,
  ) => <A, E, R>(
    step: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | SceneError, R>
  /** The event log so far. */
  readonly entries: () => ReadonlyArray<Entry>
  /**
   * Runs `effect` with the app's services, as the app would, settling until
   * it ends: `scene.run(Replay.use((replay) => replay.back))`.
   */
  readonly run: <A, E>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | SceneError>
}

/** What the scene provides: the app's history (in memory), its event log and its `Reactivity`. */
export type Provided = History | EventLog | Reactivity.Reactivity | Scope.Scope

export interface Options<L extends ReadonlyArray<Layer.Any>> {
  /** The URL the history starts at; `/` by default. */
  readonly url?: string
  /**
   * The app's services, each built on top of what the scene provides and the
   * layers before it: `[Notes.layer, Router.layer({ root, pages })]`.
   */
  readonly layers?: L
  /** How long, in real time, settling waits for work outside Effect (a Promise) before failing; 2 s by default. */
  readonly timeout?: Duration.Input
}

/** @internal */
export type LayersOut<L extends ReadonlyArray<Layer.Any>> = Layer.Success<
  L[number]
>
/** @internal What the layers need that neither the scene nor a layer before them provides. */
export type Missing<
  L extends ReadonlyArray<Layer.Any>,
  Have,
> = L extends readonly [
  infer Head extends Layer.Any,
  ...infer Tail extends ReadonlyArray<Layer.Any>,
]
  ? | Exclude<Layer.Services<Head>, Have>
    | Missing<Tail, Have | Layer.Success<Head>>
  : never
/** @internal */
export type LayersError<L extends ReadonlyArray<Layer.Any>> = Layer.Error<
  L[number]
>

/** `value` as JSON, to show in a message. */
const quote = (value: unknown): string => JSON.stringify(value) ?? String(value)

const show = (match: TextMatch) =>
  typeof match === "string" ? quote(match) : String(match)

/** Whether `actual` holds everything `expected` has. */
const holds = (actual: unknown, expected: unknown): boolean => {
  if (expected === null || typeof expected !== "object")
    return Object.is(actual, expected)
  if (actual === null || typeof actual !== "object") return false
  if (Array.isArray(expected))
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, i) => holds(actual[i], item))
    )
  return Object.entries(expected).every(([key, value]) =>
    holds((actual as Record<string, unknown>)[key], value),
  )
}

/** The message of a log call: its arguments, a Cause printed. */
const messageOf = (message: unknown): string =>
  (Array.isArray(message) ? message : [message])
    .map((part) =>
      Cause.isCause(part)
        ? Cause.pretty(part)
        : part instanceof Error
          ? (part.stack ?? part.message)
          : typeof part === "string"
            ? part
            : JSON.stringify(part),
    )
    .join("\n")

interface Task {
  readonly actor: string
  readonly state: string
}

/**
 * Renders `app` (a view, or a Layer that renders the app itself) for the
 * test's Scope: `yield* Scene.make(RouterView(), { url: "/notes", layers:
 * [Router.layer({ root, pages }), Notes.layer] })`. The scene provides an
 * in-memory `History` at `url`, an `EventLog` and a `Reactivity`, beneath
 * `layers`. It needs the `TestClock` of `it.effect`.
 */
export function make<E, R, const L extends ReadonlyArray<Layer.Any> = []>(
  app: Layer.Layer<never, E, R>,
  options?: Options<L>,
): Effect.Effect<
  Scene<Provided | LayersOut<L>>,
  E | LayersError<L> | SceneError,
  Scope.Scope | Missing<L, Provided> | Exclude<R, Provided | LayersOut<L>>
>
export function make<
  C extends Child,
  const L extends ReadonlyArray<Layer.Any> = [],
>(
  app: C,
  options?: Options<L>,
): Effect.Effect<
  Scene<Provided | LayersOut<L>>,
  LayersError<L> | SceneError,
  | Scope.Scope
  | Missing<L, Provided>
  | Exclude<ServicesOf<C>, Provided | HostEffects | LayersOut<L>>
>
export function make(
  app: Child | Layer.Layer<never, unknown, unknown>,
  options: Options<ReadonlyArray<Layer.Any>> = {},
): Effect.Effect<Scene<unknown>, unknown, unknown> {
  return Effect.gen(function* () {
    const clock = yield* testClock(yield* Clock.Clock, "Scene.make")
    const timeout = Duration.toMillis(
      Duration.fromInputUnsafe(options.timeout ?? "2 seconds"),
    )
    const scope = yield* Scope.Scope
    const { scheduler, counts } = counting(yield* Scheduler.Scheduler)

    // Failures, from every source, until a settle reports them.
    let failures: Array<string> = []
    /** Defects seen since the last check: one defect ends every fiber it goes through. */
    let reported = new WeakSet<object>()
    const failed = (text: string, defect?: unknown) => {
      if (typeof defect === "object" && defect !== null) {
        if (reported.has(defect)) return
        reported.add(defect)
      }
      failures.push(text)
    }
    /** The fiber that forked each one. */
    const parents = new WeakMap<
      Fiber.Fiber<unknown, unknown>,
      Fiber.Fiber<unknown, unknown>
    >()
    const supervisor: Supervisor.Supervisor = {
      onStart: (fiber, parent) => {
        if (parent !== undefined) parents.set(fiber, parent)
      },
      onEnd: (fiber, exit) => {
        if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return
        const defects = exit.cause.reasons.filter(Cause.isDieReason)
        if (defects.length > 0) {
          for (const reason of defects)
            failed(`a defect: ${Cause.pretty(exit.cause)}`, reason.defect)
          return
        }
        // A typed failure whose parent is gone, so nobody joins it: a fiber a component forked into its Scope.
        if (parents.get(fiber)?.pollUnsafe() !== undefined)
          for (const reason of exit.cause.reasons.filter(Cause.isFailReason))
            failed(
              `a typed failure nobody handles: ${Cause.pretty(exit.cause)}`,
              reason.error,
            )
      },
      onBlock: () => {},
      onUnblock: () => {},
    }
    const logger = Logger.make(({ logLevel, message, fiber }) => {
      if (logLevel !== "Error" && logLevel !== "Fatal") return
      const code = fiber.getRef(References.CurrentLogAnnotations)["sigil.code"]
      failed(
        `an ${logLevel.toLowerCase()} log${code === undefined ? "" : ` (${String(code)})`}: ${messageOf(message)}`,
      )
    })

    // The machines: tasks running, by actor.
    const tasks = new Map<string, Task>()
    const names = new Map<string, string>()
    const inspect = (name: string) => (event: Inspection) => {
      const key = event.actorId
      switch (event.type) {
        case "@machine.spawn":
          names.set(event.actorId, name)
          return
        case "@machine.task": {
          // One `.each` runs once per item: its key tells the runs apart.
          const id = `${key}/${event.state._tag}/${event.taskName ?? ""}/${event.key ?? ""}`
          if (event.phase === "start")
            tasks.set(id, { actor: event.actorId, state: event.state._tag })
          else tasks.delete(id)
          return
        }
        case "@machine.error":
          failed(
            `machine ${name} failed in ${event.phase} (state ${event.state._tag}, event ${event.event._tag}): ${event.error}`,
          )
          return
        case "@machine.stop":
          for (const [id, task] of tasks)
            if (task.actor === event.actorId) tasks.delete(id)
          return
        default:
          return
      }
    }
    const nameOf = (actor: string) => names.get(actor) ?? actor

    // Work the router and queries report.
    const probes = new Set<() => Busy | undefined>()
    const watchWork = (probe: () => Busy | undefined) => {
      probes.add(probe)
      return () => {
        probes.delete(probe)
      }
    }
    const watching = hooksLayer(
      "sigil/test",
      Effect.succeed({
        actor: ({ name }: { readonly name: string }) =>
          Effect.succeed({ inspect: inspect(name) }),
        busy: watchWork,
      }),
    )

    const base = Layer.mergeAll(
      History.layerMemory(options.url ?? "/"),
      Reactivity.layer,
      watching.pipe(Layer.provideMerge(EventLog.layer())),
    )
    const layers = (options.layers ?? []) as ReadonlyArray<
      Layer.Layer<never, never, never>
    >
    const services = layers.reduce<Layer.Layer<never>>(
      (built, layer) => Layer.provideMerge(layer, built),
      base as Layer.Layer<never>,
    ) as unknown as Layer.Layer<History | EventLog, never, never>

    const existing = yield* Supervisor.Supervisor
    const instrument = <A, E, R>(self: Effect.Effect<A, E, R>) =>
      self.pipe(
        Effect.withLogger(logger),
        Effect.provideService(Scheduler.Scheduler, scheduler),
        Effect.provideService(
          Supervisor.Supervisor,
          existing === undefined
            ? supervisor
            : Supervisor.combine(existing, supervisor),
        ),
      )

    const context = yield* instrument(Layer.buildWithScope(services, scope))
    const history = Context.get(context, History)
    const eventLog = Context.get(context, EventLog)

    // A listener that throws is reported on the window.
    const onError = (event: ErrorEvent) =>
      failed(`a listener threw: ${messageOf(event.error ?? event.message)}`)
    window.addEventListener("error", onError)
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => window.removeEventListener("error", onError)),
    )

    let mutations = 0
    const observer = new MutationObserver((records) => {
      mutations += records.length
    })
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    })
    yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()))

    let root: HTMLElement
    if (Layer.isLayer(app)) {
      root = document.body
      yield* instrument(
        Layer.buildWithScope(
          (app as unknown as Layer.Layer<never, never, never>).pipe(
            Layer.provide(Layer.succeedContext(context)),
          ),
          scope,
        ),
      )
    } else {
      const container = document.createElement("div")
      document.body.append(container)
      yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
      root = container
      yield* instrument(
        render(app as Child, container).pipe(
          Effect.provide(context as Context.Context<never>),
        ) as Effect.Effect<void, never, Scope.Scope>,
      )
    }

    /** Tasks a step let run, by key, until they end or `settle` waits for them. */
    const allowed = new Set<string>()

    const busy = (running: ReadonlyArray<string>): ReadonlyArray<Busy> => {
      const out: Array<Busy> = []
      for (const probe of probes) {
        const found = probe()
        if (found !== undefined) out.push(found)
      }
      for (const id of allowed) if (!tasks.has(id)) allowed.delete(id)
      for (const [id, task] of tasks) {
        if (allowed.has(id) || running.includes(nameOf(task.actor))) continue
        out.push({
          what: `the task of machine ${nameOf(task.actor)} in state ${task.state}`,
        })
      }
      return out
    }

    /** After a step with `until: "pending"`: time stands still until nothing is busy or `settle`. */
    let held = false
    const settling = (running: ReadonlyArray<string>) => ({
      clock,
      counts,
      progress: () => counts.ran + mutations,
      busy: () => busy(running),
      timeout,
    })
    const drainFor = (running: ReadonlyArray<string>) =>
      Effect.suspend(() =>
        drain(settling(running), held).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              if (held && busy(running).length === 0) held = false
            }),
          ),
        ),
      )

    /** Failures a running `expectFailure` takes, with whether each was seen. */
    let expected: Array<{ match: TextMatch; seen: boolean }> = []

    const check = Effect.suspend(() => {
      const left = failures.filter((failure) => {
        const taker = expected.find((e) =>
          typeof e.match === "string"
            ? failure.includes(e.match)
            : e.match.test(failure),
        )
        if (taker === undefined) return true
        taker.seen = true
        return false
      })
      failures = []
      reported = new WeakSet()
      return left.length === 0
        ? Effect.void
        : fail(
            `The app failed:\n${left.map((failure) => `  - ${failure.replaceAll("\n", "\n    ")}`).join("\n")}`,
          )
    })

    const settleFor = (running: ReadonlyArray<string>) =>
      Effect.andThen(drainFor(running), check)

    /** Remembers the tasks of `running` machines still going, so later settles do not wait for them. */
    const allow = (running: ReadonlyArray<string>) =>
      Effect.sync(() => {
        for (const [id, task] of tasks)
          if (running.includes(nameOf(task.actor))) allowed.add(id)
      })

    /** Whether a listener prevented the default of what the current step dispatched. */
    let prevented = false

    /** Runs a user action: a listener that throws is reported, as a browser does, not thrown to the test. */
    const user = (act: () => boolean) =>
      Effect.sync(() => {
        try {
          if (act()) prevented = true
        } catch (error) {
          failed(`a listener threw: ${messageOf(error)}`, error)
        }
      })

    /** Mutation records delivered so far, those still queued included. */
    const writesSoFar = () => {
      mutations += observer.takeRecords().length
      return mutations
    }

    const step = (
      options: StepOptions | undefined,
      act: Effect.Effect<void, SceneError>,
    ): Step => {
      const running = options?.running ?? []
      return settleFor([]).pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (options?.until === "pending") held = true
            prevented = false
            return { writes: writesSoFar(), computations: computationRuns() }
          }),
        ),
        Effect.tap(() => act),
        Effect.tap(() => settleFor(running)),
        Effect.tap(() => allow(running)),
        Effect.map((before): StepResult => ({
          writes: writesSoFar() - before.writes,
          computations: computationRuns() - before.computations,
          defaultPrevented: prevented,
        })),
      )
    }

    const candidates = (elements: ReadonlyArray<Element>) =>
      elements.length === 0
        ? ""
        : `:\n${elements.map((element) => `  - ${describe(element)}`).join("\n")}`

    const all = (locator: Locator, hidden?: boolean) =>
      Effect.try({
        try: () =>
          locator.all(root, hidden === undefined ? undefined : { hidden }),
        catch: (error) =>
          new SceneError({
            message: error instanceof Error ? error.message : String(error),
          }),
      })

    /** The one element `locator` matches. */
    const one = (locator: Locator) =>
      Effect.flatMap(all(locator), (found) =>
        found.length === 1
          ? Effect.succeed(found[0] as HTMLElement)
          : fail(
              found.length === 0
                ? `${locator.description} matched no element. The page shows:\n${outline(root)}`
                : `${locator.description} matched ${found.length} elements${candidates(found)}`,
            ),
      )

    const actionable = (locator: Locator) =>
      one(locator).pipe(
        Effect.filterOrElse(
          (element) => !disabled(element),
          (element) =>
            fail(`${locator.description} is disabled: ${describe(element)}`),
        ),
      )

    const settle = Effect.suspend(() => {
      allowed.clear()
      held = false
      return settleFor([])
    })

    const expectOne =
      (locator: Locator) =>
      (test: (element: HTMLElement) => string | undefined) =>
        settleFor([]).pipe(
          Effect.andThen(one(locator)),
          Effect.flatMap((element) => {
            const problem = test(element)
            return problem === undefined
              ? Effect.void
              : fail(`${locator.description} ${problem}: ${describe(element)}`)
          }),
        )

    /** The element the pointer is on. */
    let hovered: Element | undefined

    const scene: Scene<unknown> = {
      root,
      click: (locator, options) =>
        step(
          options,
          Effect.flatMap(actionable(locator), (element) =>
            user(() => click(element, 1)),
          ),
        ),
      dblclick: (locator, options) =>
        step(
          options,
          Effect.flatMap(actionable(locator), (element) =>
            user(() => {
              const first = click(element, 1)
              const second = click(element, 2)
              return !mouse(element, "dblclick", 2) || first || second
            }),
          ),
        ),
      hover: (locator, options) =>
        step(
          options,
          Effect.flatMap(one(locator), (element) =>
            user(() => {
              const from = hovered
              hovered = element
              return hover(from, element)
            }),
          ),
        ),
      type: (locator, text, options) =>
        step(
          options,
          Effect.flatMap(actionable(locator), (element) =>
            user(() => type(element, text)),
          ),
        ),
      upload: (locator, files, options) =>
        step(
          options,
          Effect.flatMap(actionable(locator), (element) =>
            !(element instanceof HTMLInputElement) || element.type !== "file"
              ? fail(
                  `${locator.description} is not an <input type="file">: ${describe(element)}`,
                )
              : files.length > 1 && !element.multiple
                ? fail(
                    `${locator.description} takes one file (it has no multiple), not ${files.length}: ${describe(element)}`,
                  )
                : user(() => upload(element, files)),
          ),
        ),
      press: (key, locator, options) =>
        step(
          options,
          Effect.flatMap(
            locator === undefined
              ? Effect.succeed(
                  (document.activeElement as HTMLElement | null) ??
                    document.body,
                )
              : actionable(locator),
            (element) => user(() => press(element, key)),
          ),
        ),
      select: (locator, option, options) =>
        step(
          options,
          Effect.flatMap(actionable(locator), (element) =>
            element instanceof HTMLSelectElement
              ? pick(element, option)
                ? Effect.void
                : fail(
                    `${locator.description} has no option ${JSON.stringify(option)}; it has ${Array.from(element.options, (o) => JSON.stringify(o.value)).join(", ")}`,
                  )
              : fail(
                  `${locator.description} is not a <select>: ${describe(element)}`,
                ),
          ),
        ),
      navigate: (href, options) =>
        step(
          options,
          Effect.sync(() => history.push(href)),
        ),
      advance: (duration, options) => step(options, clock.adjust(duration)),
      settle,
      expect: (locator) => {
        const expectThat = expectOne(locator)
        return {
          toHaveText: (match) =>
            expectThat((element) => {
              const text = textOf(element)
              return matches(match, text)
                ? undefined
                : `has text ${JSON.stringify(text)}, not ${show(match)}`
            }),
          toHaveTexts: (expected) =>
            settleFor([]).pipe(
              Effect.andThen(all(locator)),
              Effect.flatMap((found) => {
                const texts = found.map((element) => textOf(element))
                return texts.length === expected.length &&
                  expected.every((match, i) => matches(match, texts[i]!))
                  ? Effect.void
                  : fail(
                      `${locator.description} has texts ${JSON.stringify(texts)}, not [${expected.map(show).join(", ")}]`,
                    )
              }),
            ),
          toBeVisible: expectThat((element) =>
            isVisible(element) ? undefined : "is hidden",
          ),
          toBeHidden: settleFor([]).pipe(
            Effect.andThen(all(locator, true)),
            Effect.flatMap((found) => {
              const visible = found.filter(isVisible)
              return found.length === 0
                ? fail(
                    `${locator.description} matched no element, shown or hidden: an element that is gone is toBeAbsent`,
                  )
                : visible.length === 0
                  ? Effect.void
                  : fail(
                      `${locator.description} is shown${candidates(visible)}`,
                    )
            }),
          ),
          toBeAbsent: settleFor([]).pipe(
            Effect.andThen(all(locator, true)),
            Effect.flatMap((found) =>
              found.length === 0
                ? Effect.void
                : fail(
                    `${locator.description} is in the page${candidates(found)}`,
                  ),
            ),
          ),
          toBeDisabled: expectThat((element) =>
            disabled(element) ? undefined : "is enabled",
          ),
          toBeEnabled: expectThat((element) =>
            disabled(element) ? "is disabled" : undefined,
          ),
          toHaveValue: (value) =>
            expectThat((element) => {
              const actual = (element as HTMLInputElement).value
              return actual === value
                ? undefined
                : `has value ${JSON.stringify(actual)}, not ${JSON.stringify(value)}`
            }),
          toBeFocused: expectThat((element) =>
            document.activeElement === element
              ? undefined
              : `is not focused (${document.activeElement === null ? "nothing is" : describe(document.activeElement)})`,
          ),
          toHaveAttribute: (name, value) =>
            expectThat((element) => {
              const actual = element.getAttribute(name)
              return actual === value
                ? undefined
                : `has ${name}=${JSON.stringify(actual)}, not ${JSON.stringify(value)}`
            }),
        }
      },
      expectUrl: (match) =>
        settleFor([]).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              const href = history.location().href
              return matches(match, href)
                ? Effect.void
                : fail(`The URL is ${quote(href)}, not ${show(match)}`)
            }),
          ),
        ),
      expectLog: (kind, match = {}) =>
        settleFor([]).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              const ofKind = eventLog
                .entries()
                .filter((entry) => entry.kind === kind)
              const found = ofKind.findLast(
                (entry) =>
                  (match.name === undefined ||
                    matches(match.name, entry.name)) &&
                  (match.detail === undefined ||
                    holds(entry.detail, match.detail)),
              )
              return found !== undefined
                ? Effect.succeed(found)
                : fail(
                    `No ${kind} entry${match.name === undefined ? "" : ` named ${show(match.name)}`}${match.detail === undefined ? "" : ` with ${quote(match.detail)}`} in the event log. Its ${kind} entries:\n${ofKind.length === 0 ? "  (none)" : ofKind.map((entry) => `  - ${entry.name} ${quote(entry.detail)}`).join("\n")}`,
                  )
            }),
          ),
        ),
      expectFailure: (match) => (self) =>
        Effect.suspend(() => {
          const expectation = { match, seen: false }
          expected = [...expected, expectation]
          return self.pipe(
            Effect.ensuring(
              Effect.sync(() => {
                expected = expected.filter((e) => e !== expectation)
              }),
            ),
            Effect.tap(() =>
              expectation.seen
                ? Effect.void
                : fail(
                    `Expected a failure matching ${show(match)}; there was none.`,
                  ),
            ),
          )
        }),
      entries: () => eventLog.entries(),
      run: Effect.fnUntraced(function* <A, E>(
        effect: Effect.Effect<A, E, unknown>,
      ) {
        yield* settleFor([])
        const fiber = yield* instrument(
          Effect.forkIn(
            effect.pipe(Effect.provide(context as Context.Context<unknown>)),
            scope,
          ),
        )
        const unwatch = watchWork(() =>
          fiber.pollUnsafe() === undefined
            ? { what: "the effect given to scene.run" }
            : undefined,
        )
        yield* Effect.ensuring(settleFor([]), Effect.sync(unwatch))
        return yield* Fiber.join(fiber)
      }),
    }
    yield* settleFor([])
    return scene
  })
}

const disabled = (element: Element): boolean =>
  (element as HTMLButtonElement).disabled === true ||
  element.getAttribute("aria-disabled") === "true" ||
  element.closest("fieldset[disabled]") !== null

/** The shown elements with a role or text, one per line, to say what the page has when nothing matched. */
const outline = (root: Element): string => {
  const lines: Array<string> = []
  for (const element of Array.from(root.querySelectorAll("*"))) {
    if (!isVisible(element)) continue
    const line = describe(element)
    if (/ role=/.test(line)) lines.push(`  - ${line}`)
    if (lines.length >= 40) {
      lines.push("  …")
      break
    }
  }
  return lines.length === 0 ? "  (nothing with a role)" : lines.join("\n")
}

const focusable = (element: Element) =>
  element instanceof HTMLElement &&
  !disabled(element) &&
  isVisible(element) &&
  (element.tabIndex >= 0 ||
    element.hasAttribute("tabindex") ||
    ["a", "button", "input", "select", "textarea"].includes(element.localName))

/** Dispatches a pointer event (a mouse event where there is no `PointerEvent`); whether no listener prevented its default. */
const pointer = (element: Element, type: string, detail = 0, bubbles = true) =>
  element.dispatchEvent(
    new (typeof PointerEvent === "function" ? PointerEvent : MouseEvent)(type, {
      bubbles,
      cancelable: bubbles,
      composed: bubbles,
      button: 0,
      detail,
    }),
  )

const mouse = (element: Element, type: string, detail = 0, bubbles = true) =>
  element.dispatchEvent(
    new MouseEvent(type, {
      bubbles,
      cancelable: bubbles,
      composed: bubbles,
      button: 0,
      detail,
    }),
  )

/** One click (`detail` counts them, as a browser does); whether its `click` had its default prevented. */
const click = (element: HTMLElement, detail: number): boolean => {
  pointer(element, "pointerdown")
  mouse(element, "mousedown", detail)
  const target = element.closest<HTMLElement>(
    "a[href],button,input,select,textarea,[tabindex]",
  )
  if (target !== null && focusable(target)) target.focus()
  pointer(element, "pointerup")
  mouse(element, "mouseup", detail)
  return !pointer(element, "click", detail)
}

/** `element` and its ancestors, innermost first. */
const chain = (element: Element | undefined): Array<Element> => {
  const out: Array<Element> = []
  for (let el = element ?? null; el !== null; el = el.parentElement)
    out.push(el)
  return out
}

/** The pointer leaves `from` (when it was on an element) for `to`. */
const hover = (from: Element | undefined, to: Element): boolean => {
  if (from !== to) {
    const left = from?.isConnected === true ? chain(from) : []
    const entered = chain(to)
    if (left.length > 0) {
      pointer(from!, "pointerout")
      mouse(from!, "mouseout")
      for (const el of left.filter((el) => !entered.includes(el))) {
        pointer(el, "pointerleave", 0, false)
        mouse(el, "mouseleave", 0, false)
      }
    }
    pointer(to, "pointerover")
    mouse(to, "mouseover")
    for (const el of entered.filter((el) => !left.includes(el)).reverse()) {
      pointer(el, "pointerenter", 0, false)
      mouse(el, "mouseenter", 0, false)
    }
  }
  pointer(to, "pointermove")
  mouse(to, "mousemove")
  return false
}

/** Picks `files` in the file input, as the file chooser does. */
const upload = (
  element: HTMLInputElement,
  files: ReadonlyArray<File>,
): boolean => {
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  element.files = transfer.files
  element.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
  element.dispatchEvent(new Event("change", { bubbles: true }))
  return false
}

const keyboard = (
  element: Element,
  type: string,
  key: string,
  modifiers: Modifiers,
) =>
  element.dispatchEvent(
    new KeyboardEvent(type, {
      key,
      bubbles: true,
      cancelable: true,
      composed: true,
      ...modifiers,
    }),
  )

interface Modifiers {
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly metaKey: boolean
}

const type = (element: HTMLElement, text: string): boolean => {
  element.focus()
  const field = element as HTMLInputElement
  const none: Modifiers = {
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  }
  if (field.value !== "") {
    field.value = ""
    element.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "deleteContentBackward",
      }),
    )
  }
  for (const char of text) {
    if (keyboard(element, "keydown", char, none)) {
      field.value = field.value + char
      element.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          data: char,
          inputType: "insertText",
        }),
      )
    }
    keyboard(element, "keyup", char, none)
  }
  element.dispatchEvent(new Event("change", { bubbles: true }))
  return false
}

/** Presses `chord` on `element`; whether its `keydown` had its default prevented. */
const press = (element: HTMLElement, chord: string): boolean => {
  const parts = chord.split("+")
  const key = parts.pop()!
  const modifiers: Modifiers = {
    shiftKey: parts.includes("Shift"),
    ctrlKey: parts.includes("Control"),
    altKey: parts.includes("Alt"),
    metaKey: parts.includes("Meta"),
  }
  if (element !== document.activeElement && focusable(element)) element.focus()
  const proceed = keyboard(element, "keydown", key, modifiers)
  if (proceed) {
    const activates =
      element.localName === "button" ||
      (element.localName === "a" && element.hasAttribute("href")) ||
      element.getAttribute("role") === "button" ||
      element.getAttribute("role") === "tab"
    if (key === "Enter" && activates) element.click()
    else if (key === "Enter" && element instanceof HTMLInputElement)
      element.form?.requestSubmit()
    else if (key === "Tab") {
      const order = Array.from(document.querySelectorAll("*")).filter(
        (el) => focusable(el) && (el as HTMLElement).tabIndex >= 0,
      ) as Array<HTMLElement>
      const at = order.indexOf(element)
      const next = modifiers.shiftKey
        ? order[at <= 0 ? order.length - 1 : at - 1]
        : order[at + 1 >= order.length ? 0 : at + 1]
      next?.focus()
    }
  }
  const up = keyboard(element, "keyup", key, modifiers)
  if (proceed && up && key === " " && element.localName === "button")
    element.click()
  return !proceed
}

const pick = (element: HTMLSelectElement, option: string): boolean => {
  const found = Array.from(element.options).find(
    (o) => o.value === option || normalize(o.text) === normalize(option),
  )
  if (found === undefined) return false
  element.value = found.value
  element.dispatchEvent(new Event("input", { bubbles: true }))
  element.dispatchEvent(new Event("change", { bubbles: true }))
  return true
}
