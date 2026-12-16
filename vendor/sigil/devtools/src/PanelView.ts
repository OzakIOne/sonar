import { Tabs } from "@sigil/kit"
import { Context, Effect, FiberSet, Predicate, Schema } from "effect"
import * as diagnostics from "sigil/diagnostics"
import { Inspector, type LiveActor, unwatched } from "sigil/devtools"
import { h } from "sigil/dom"
import { type Entry, EventLog, type Kind } from "sigil/log"
import { useMachine, valueMachine } from "sigil/machine"
import { component, For, Show } from "sigil/render"
import { Recording, Replay, type ReplayShape } from "sigil/replay"
import type { RouterShape } from "sigil/router"
import type { Accessor } from "sigil/signal"
import { classes } from "./theme.ts"

/**
 * The in-page devtools panel: a sigil app over the running app's
 * `Inspector`, `EventLog` and (when provided) `Replay`. A button opens it;
 * its tabs show the live actors and their state, the event log (filtered by
 * kind, grouped by trace), the router's matches and loader timings, the
 * diagnostics with their fix, and the replay's timeline.
 */

const kinds = [
  "navigate",
  "loader",
  "reload",
  "invalidate",
  "actor",
  "transition",
  "diagnostic",
  "port",
] as const satisfies ReadonlyArray<Kind>
const KindSchema = Schema.Literals(kinds)

const sections = ["actors", "log", "router", "diagnostics", "timeline"] as const
const titles: { readonly [K in (typeof sections)[number]]: string } = {
  actors: "Actors",
  log: "Event log",
  router: "Router",
  diagnostics: "Diagnostics",
  timeline: "Timeline",
}

/** Whether the panel is open. */
const opened = valueMachine({
  name: "devtools.open",
  schema: Schema.Boolean,
  initial: false,
  events: { Toggle: {} },
  on: { Toggle: (open) => !open },
})

/** The kinds the event log shows. */
const shown = valueMachine({
  name: "devtools.kinds",
  schema: Schema.Array(KindSchema),
  initial: [...kinds] as ReadonlyArray<Kind>,
  events: { Toggle: { kind: KindSchema } },
  on: {
    Toggle: (shown, { kind }) =>
      shown.includes(kind)
        ? shown.filter((one) => one !== kind)
        : kinds.filter((one) => one === kind || shown.includes(one)),
  },
})

const decodeRecording = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Recording),
)
const encodeRecording = Schema.encodeSync(Schema.fromJsonString(Recording))

/** Loads an exported recording (its JSON text) into the replay. */
const loading = valueMachine({
  name: "devtools.load",
  task: {
    input: Schema.String,
    error: Schema.String,
    run: ({ input }) =>
      decodeRecording(input).pipe(
        Effect.mapError(() => "Not a recording: the file does not decode."),
        Effect.flatMap((recording) =>
          Effect.flatMap(Effect.service(Replay), (replay) =>
            replay.load(recording),
          ),
        ),
      ),
  },
})

const json = (value: unknown) => JSON.stringify(value, null, 2)

const short = (value: unknown, max = 120) => {
  const text = JSON.stringify(value) ?? ""
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

const ActorsView = (actors: Accessor<ReadonlyArray<LiveActor>>) =>
  h.div(
    h.p({ class: classes.muted, role: "status" }, () =>
      actors().length === 1
        ? "1 actor running"
        : `${actors().length} actors running`,
    ),
    h.ul(
      { class: classes.list, "aria-label": "Actors" },
      For({
        each: actors,
        key: (actor) => actor.id,
        children: (actor) =>
          h.li(
            { class: classes.item, "aria-label": actor.id },
            h.strong({ class: classes.mono }, actor.id),
            " ",
            h.span({ class: classes.muted }, () => tagOf(actor.state())),
            h.pre({ class: classes.code }, () => json(actor.state())),
          ),
      }),
    ),
  )

const tagOf = (state: unknown) =>
  Predicate.isObject(state) && "_tag" in state && typeof state._tag === "string"
    ? state._tag
    : ""

interface Group {
  readonly key: string
  readonly traceId: string | undefined
  readonly entries: ReadonlyArray<Entry>
}

/** The entries of `kinds`, the last `limit`, grouped by trace in order of first entry; an entry with no trace is its own group. */
export const groupsOf = (
  entries: ReadonlyArray<Entry>,
  shownKinds: ReadonlyArray<Kind>,
  limit = 300,
): ReadonlyArray<Group> => {
  const groups = new Map<
    string,
    { traceId: string | undefined; entries: Array<Entry> }
  >()
  for (const entry of entries
    .filter((one) => shownKinds.includes(one.kind))
    .slice(-limit)) {
    const key = entry.traceId ?? `seq-${entry.seq}`
    const group = groups.get(key)
    if (group === undefined)
      groups.set(key, { traceId: entry.traceId, entries: [entry] })
    else group.entries.push(entry)
  }
  return [...groups].map(([key, group]) => ({ key, ...group }))
}

const EntryView = (entry: Entry) =>
  h.li(
    { class: classes.item },
    h.span({ class: classes.mono }, `#${entry.seq} `),
    h.strong(entry.kind),
    ` ${entry.name} `,
    h.span({ class: `${classes.mono} ${classes.muted}` }, short(entry.detail)),
  )

const LogView = component(
  Effect.fnUntraced(function* (log: EventLog["Service"]) {
    const filter = yield* useMachine(shown)
    const groups = () => groupsOf(log.entries(), filter.value())
    const entriesOf = (key: string) => () =>
      groups().find((group) => group.key === key)?.entries ?? []
    return h.div(
      h.div(
        { class: classes.row, role: "group", "aria-label": "Kinds" },
        ...kinds.map((kind) =>
          h.button(
            {
              class: classes.button,
              "aria-pressed": () => String(filter.value().includes(kind)),
              onClick: () => filter.send.Toggle({ kind }),
            },
            kind,
          ),
        ),
      ),
      h.div(
        { "aria-label": "Traces" },
        For({
          each: groups,
          key: (group) => group.key,
          fallback: h.section({ class: classes.muted }, "No entries."),
          children: (group) =>
            h.section(
              {
                class: classes.group,
                "aria-label":
                  group.traceId === undefined
                    ? `entry ${group.key.slice(4)}`
                    : `trace ${group.traceId}`,
              },
              h.p(
                { class: `${classes.mono} ${classes.muted}` },
                group.traceId === undefined
                  ? "no trace"
                  : `trace ${group.traceId.slice(0, 8)}`,
                () => ` · ${entriesOf(group.key)().length}`,
              ),
              h.ul(
                { class: classes.list },
                For({
                  each: entriesOf(group.key),
                  key: (entry) => entry.seq,
                  children: EntryView,
                }),
              ),
            ),
        }),
      ),
    )
  }),
)

type Match = ReturnType<RouterShape["matches"]>[number]

const detailOf = (entry: Entry): { readonly [key: string]: unknown } =>
  Predicate.isObject(entry.detail) && !Array.isArray(entry.detail)
    ? (entry.detail as { readonly [key: string]: unknown })
    : {}

const loadersOf = (entries: ReadonlyArray<Entry>) =>
  entries.filter((entry) => entry.kind === "loader")

const timing = (entry: Entry | undefined) => {
  if (entry === undefined) return "cached"
  const detail = detailOf(entry)
  return `${String(detail.ms)} ms · ${String(detail.outcome)}${detail.preload === true ? " · preload" : ""}`
}

const RouterView = (
  router: Accessor<RouterShape | undefined>,
  log: EventLog["Service"],
) => {
  const lastLoad = (match: Match) => () =>
    loadersOf(log.entries()).findLast(
      (entry) => detailOf(entry).match === match.id,
    )
  return () => {
    const shape = router()
    if (shape === undefined)
      return h.p({ class: classes.muted }, "No router is running.")
    return h.div(
      h.p(
        "Location ",
        h.code(
          { class: classes.mono, "aria-label": "Location" },
          () => shape.location().href,
        ),
        () => {
          const pending = shape.pendingLocation()
          return pending === undefined ? "" : ` · loading ${pending.href}`
        },
      ),
      h.table(
        { class: classes.table, "aria-label": "Matches" },
        h.thead(
          h.tr(h.th("Route"), h.th("Match"), h.th("Status"), h.th("Loader")),
        ),
        h.tbody(
          For({
            each: shape.matches,
            key: (match) => match.id,
            children: (match) =>
              h.tr(
                h.td({ class: classes.mono }, match.route.fullPath || "/"),
                h.td({ class: classes.mono }, match.id),
                h.td(() => match.status()),
                h.td(() =>
                  match.route.options.loader === undefined
                    ? "no loader"
                    : timing(lastLoad(match)()),
                ),
              ),
          }),
        ),
      ),
      h.h3({ class: classes.heading }, "Loaders"),
      h.ul(
        { class: classes.list, "aria-label": "Loaders" },
        For({
          each: () => loadersOf(log.entries()).slice(-30).reverse(),
          key: (entry) => entry.seq,
          fallback: h.li({ class: classes.muted }, "No loader ran yet."),
          children: (entry) =>
            h.li(
              { class: classes.item },
              h.span({ class: classes.mono }, `${entry.name} `),
              h.span({ class: classes.muted }, timing(entry)),
            ),
        }),
      ),
    )
  }
}

const codes = new Map(
  Object.values(diagnostics)
    .filter(
      (value): value is diagnostics.Diagnostic =>
        Predicate.isObject(value) && "code" in value && "fix" in value,
    )
    .map((diagnostic) => [diagnostic.code, diagnostic]),
)

const DiagnosticsView = (log: EventLog["Service"]) => {
  const reported = () =>
    log.entries().filter((entry) => entry.kind === "diagnostic")
  return h.ul(
    { class: classes.list, "aria-label": "Diagnostics" },
    For({
      each: reported,
      key: (entry) => entry.seq,
      fallback: h.li({ class: classes.muted }, "No diagnostics."),
      children: (entry) => {
        const known = codes.get(entry.name)
        const where = detailOf(entry).where
        return h.li(
          { class: classes.item, "aria-label": entry.name },
          h.strong({ class: classes.warn }, entry.name),
          typeof where === "string" ? ` in ${where}` : "",
          h.p(known?.what ?? ""),
          h.p(
            { class: classes.muted },
            known === undefined ? "" : `Fix: ${known.fix}`,
          ),
        )
      },
    }),
  )
}

const TimelineView = component(
  Effect.fnUntraced(function* (props: {
    readonly replay: ReplayShape
    readonly log: EventLog["Service"]
  }) {
    const { replay, log } = props
    const run = yield* FiberSet.makeRuntime<never, void, never>()
    const load = yield* useMachine(loading, {
      provide: Context.make(Replay, replay),
    })
    const travelling = () => replay.at() !== undefined
    const bySeq = () =>
      new Map(log.entries().map((entry) => [entry.seq, entry]))
    const exported = () =>
      `data:application/json,${encodeURIComponent(encodeRecording({ entries: log.entries() }))}`
    return h.div(
      h.div(
        { class: classes.row },
        h.button(
          { class: classes.button, onClick: () => void run(replay.back) },
          "◀ Back",
        ),
        h.button(
          {
            class: classes.button,
            disabled: () => !travelling(),
            onClick: () => void run(replay.forward),
          },
          "Forward ▶",
        ),
        h.button(
          {
            class: classes.button,
            disabled: () => !travelling(),
            onClick: () => void run(replay.resume),
          },
          "Resume",
        ),
        h.span({ role: "status", "aria-label": "Replay" }, () => {
          const at = replay.at()
          const steps = replay.steps()
          return at === undefined
            ? `live · ${steps.length} steps`
            : `step ${steps.indexOf(at) + 1} of ${steps.length} (#${at})`
        }),
      ),
      h.div(
        { class: classes.row },
        h.a(
          {
            class: classes.button,
            href: exported,
            ref: (a) => {
              a.download = "sigil-recording.json"
            },
          },
          "Export recording",
        ),
        h.label(
          { class: classes.button },
          "Load recording ",
          h.input({
            type: "file",
            ref: (input) => {
              input.accept = "application/json"
            },
            onChange: (event) => {
              const file = (event.currentTarget as HTMLInputElement).files?.[0]
              if (file !== undefined)
                void file.text().then((text) => load.run(text))
            },
          }),
        ),
        h.span(
          { role: "alert", class: classes.error },
          () => load.error() ?? "",
        ),
      ),
      h.ol(
        { class: classes.list, "aria-label": "Steps" },
        For({
          each: replay.steps,
          key: (seq) => seq,
          fallback: h.li({ class: classes.muted }, "No steps recorded yet."),
          children: (seq) => {
            const entry = () => bySeq().get(seq)
            return h.li(
              h.button(
                {
                  class: () =>
                    replay.at() === seq ? classes.current : classes.button,
                  "aria-current": () =>
                    replay.at() === seq ? "step" : undefined,
                  onClick: () => void run(replay.goTo(seq)),
                },
                () => {
                  const one = entry()
                  if (one === undefined) return `#${seq}`
                  const detail = detailOf(one)
                  return one.kind === "transition"
                    ? `#${seq} ${String(detail.actor)} ${String(detail.event)} → ${String(detail.to)}`
                    : `#${seq} navigate ${String(detail.href)}`
                },
              ),
            )
          },
        }),
      ),
    )
  }),
)

const Body = component(
  Effect.fnUntraced(function* () {
    const inspector = yield* Inspector
    const log = yield* EventLog
    const replay = yield* Effect.serviceOption(Replay)
    const open = yield* useMachine(opened)
    const tabs = yield* Tabs.use({ values: sections, label: "Devtools" })
    return h.div(
      { class: classes.root },
      Show({
        when: open.value,
        children: h.section(
          { class: classes.panel, "aria-label": "sigil devtools" },
          h.div(
            { class: classes.tabs, bind: tabs.list },
            ...sections.map((section) =>
              h.button(
                { class: classes.tab, bind: tabs.trigger(section) },
                titles[section],
              ),
            ),
          ),
          h.div(
            { class: classes.content, bind: tabs.content("actors") },
            ActorsView(inspector.actors),
          ),
          h.div(
            { class: classes.content, bind: tabs.content("log") },
            LogView(log),
          ),
          h.div(
            { class: classes.content, bind: tabs.content("router") },
            RouterView(inspector.router, log),
          ),
          h.div(
            { class: classes.content, bind: tabs.content("diagnostics") },
            DiagnosticsView(log),
          ),
          h.div(
            { class: classes.content, bind: tabs.content("timeline") },
            replay._tag === "Some"
              ? TimelineView({ replay: replay.value, log })
              : h.p(
                  { class: classes.muted },
                  "Provide Replay.layer (around this panel) for time travel.",
                ),
          ),
        ),
      }),
      h.button(
        {
          class: classes.toggle,
          "aria-expanded": () => String(open.value()),
          onClick: () => open.send.Toggle(),
        },
        () => (open.value() ? "Close devtools" : "sigil devtools"),
      ),
    )
  }),
)

/**
 * The panel: the button that opens it, and its tabs. It renders unwatched:
 * its own actors are not in the event log, the replay, WebMCP or the
 * inspector, and it stays usable while the replay travels.
 */
export const Panel = () => unwatched(Body())
