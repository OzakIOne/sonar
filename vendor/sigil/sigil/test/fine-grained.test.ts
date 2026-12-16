import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { component, For } from "sigil/render"
import { Event, Machine, type Senders, State, useMachine } from "sigil/machine"

/**
 * Machines are the only writers of app state; views read it through
 * `select` and `project`. These tests prove a transition writes only the DOM
 * nodes whose value changed.
 */

/** Records every DOM mutation under `root` while `effect` runs. */
const mutations = Effect.fnUntraced(function* <A, E, R>(
  root: Node,
  effect: Effect.Effect<A, E, R>,
) {
  const records: Array<MutationRecord> = []
  const observer = new MutationObserver((list) => records.push(...list))
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  })
  yield* effect
  records.push(...observer.takeRecords())
  observer.disconnect()
  return records
})

const CounterState = State({
  Counting: { count: Schema.Number, label: Schema.String },
})
const CounterEvent = Event({ Increment: {}, Rename: { label: Schema.String } })
const counterMachine = Machine.make({
  name: "counter",
  state: CounterState,
  event: CounterEvent,
  initial: CounterState.Counting({ count: 0, label: "clicks" }),
})
  .on(CounterState.Counting, CounterEvent.Increment, ({ state }) =>
    CounterState.Counting.with(state, { count: state.count + 1 }),
  )
  .on(CounterState.Counting, CounterEvent.Rename, ({ state, event }) =>
    CounterState.Counting.with(state, { label: event.label }),
  )

it.effect("select: an event writes the one text node whose value changed", () =>
  Effect.gen(function* () {
    let send!: Senders<typeof CounterEvent.Type>
    const Counter = component(() =>
      Effect.gen(function* () {
        const counter = yield* useMachine(counterMachine)
        send = counter.send
        return h.section(
          h.p(counter.select((s) => s.label)),
          h.p(counter.select((s) => s.count)),
          h.ul(Array.from({ length: 50 }, (_, i) => h.li(`static ${i}`))),
        )
      }),
    )
    const container = document.createElement("div")
    yield* render(Counter(), container)
    const [label, count] = [...container.querySelectorAll("p")].map(
      (p) => p.firstChild!,
    )
    const records = yield* mutations(
      container,
      Effect.sync(() => send.Increment()),
    )
    expect(count!.textContent).toBe("1")
    expect(records.map((r) => [r.type, r.target])).toEqual([
      ["characterData", count],
    ])
    // The label's binding did not run: its node was not touched either.
    const renamed = yield* mutations(
      container,
      Effect.sync(() => send.Rename({ label: "taps" })),
    )
    expect(renamed.map((r) => [r.type, r.target])).toEqual([
      ["characterData", label],
    ])
  }).pipe(Effect.scoped),
)

const Row = Schema.Struct({ id: Schema.Number, title: Schema.String })
const ListState = State({ Shown: { rows: Schema.Array(Row) } })
const ListEvent = Event({
  Rename: { id: Schema.Number, title: Schema.String },
  Remove: { id: Schema.Number },
  Prepend: { row: Row },
})
const listMachine = Machine.make({
  name: "list",
  state: ListState,
  event: ListEvent,
  initial: (input: { readonly size: number }) =>
    ListState.Shown({
      rows: Array.from({ length: input.size }, (_, id) => ({
        id,
        title: `row ${id}`,
      })),
    }),
})
  .on(ListState.Shown, ListEvent.Rename, ({ state, event }) =>
    ListState.Shown({
      rows: state.rows.map((row) =>
        row.id === event.id ? { ...row, title: event.title } : row,
      ),
    }),
  )
  .on(ListState.Shown, ListEvent.Remove, ({ state, event }) =>
    ListState.Shown({ rows: state.rows.filter((row) => row.id !== event.id) }),
  )
  .on(ListState.Shown, ListEvent.Prepend, ({ state, event }) =>
    ListState.Shown({ rows: [event.row, ...state.rows] }),
  )

/** How many times `For` asked a row for its key: once per row each time it walks the list. */
let keyed = 0

const mountList = Effect.gen(function* () {
  let send!: Senders<typeof ListEvent.Type>
  const List = component(() =>
    Effect.gen(function* () {
      const list = yield* useMachine(listMachine, { input: { size: 10_000 } })
      send = list.send
      const rows = list.project((s) => s.rows)
      return h.ul(
        For({
          each: rows,
          key: (row) => {
            keyed++
            return row.id
          },
          children: (row) => h.li(() => row.title),
        }),
      )
    }),
  )
  const container = document.createElement("div")
  yield* render(List(), container)
  return { container, send }
})

it.effect(
  "project: renaming row 500 of 10,000 writes row 500's text and nothing else",
  () =>
    Effect.gen(function* () {
      const { container, send } = yield* mountList
      const items = container.querySelectorAll("li")
      expect(items).toHaveLength(10_000)
      const text = items[500]!.firstChild!
      keyed = 0
      const records = yield* mutations(
        container,
        Effect.sync(() => send.Rename({ id: 500, title: "changed" })),
      )
      expect(text.textContent).toBe("changed")
      expect(records.map((r) => [r.type, r.target])).toEqual([
        ["characterData", text],
      ])
      // The list's order did not change, so For did not walk the 10,000 rows.
      expect(keyed).toBe(0)
    }).pipe(Effect.scoped),
)

it.effect(
  "project: removing or adding a row keeps every other row's nodes",
  () =>
    Effect.gen(function* () {
      const { container, send } = yield* mountList
      const before = [...container.querySelectorAll("li")]
      send.Remove({ id: 3 })
      send.Prepend({ row: { id: -1, title: "new" } })
      const after = [...container.querySelectorAll("li")]
      expect(after).toHaveLength(10_000)
      expect(after[0]!.textContent).toBe("new")
      // Rows 0, 1, 2 and 4… are the same elements as before.
      expect(after.slice(1, 4)).toEqual(before.slice(0, 3))
      for (const [i, row] of after.slice(4, 50).entries())
        expect(row).toBe(before[i + 4])
    }).pipe(Effect.scoped),
)

it.effect("a projection is read-only: machines are the only writers", () =>
  Effect.gen(function* () {
    let read!: () => ReadonlyArray<{ readonly title: string }>
    const List = component(() =>
      Effect.gen(function* () {
        const list = yield* useMachine(listMachine, { input: { size: 3 } })
        read = list.project((s) => s.rows)
        return h.p("list")
      }),
    )
    yield* render(List(), document.createElement("div"))
    expect(() => {
      ;(read()[0] as { title: string }).title = "nope"
    }).toThrow(/read-only/)
  }).pipe(Effect.scoped),
)
