import { it } from "@effect/vitest"
import { Deferred, Effect, Schema } from "effect"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import { component, For } from "sigil/render"
import {
  Event as MachineEvent,
  Machine,
  State,
  useMachine,
} from "sigil/machine"

/**
 * User-caused async work is a machine `.task` owned by a state. `Saving` has
 * no transition for `Save`, so a second click while it runs is ignored;
 * leaving `Saving` interrupts the write; a failed write goes to `Failed`;
 * the note being saved is kept in `Saving`, so the view shows it at once and
 * it is gone when the write fails. These tests drive the machine through the
 * DOM.
 */

const NotesState = State({
  Idle: { saved: Schema.Array(Schema.String) },
  Saving: { saved: Schema.Array(Schema.String), pending: Schema.String },
  Failed: { saved: Schema.Array(Schema.String), reason: Schema.String },
})
const NotesEvent = MachineEvent({
  Save: { note: Schema.String },
  Saved: {},
  Rejected: { reason: Schema.String },
  Cancel: {},
})

/** The notes machine; `write` is the server call each test controls. */
const notesMachine = (write: (note: string) => Effect.Effect<void, string>) =>
  Machine.make({
    name: "tasks",
    state: NotesState,
    event: NotesEvent,
    initial: NotesState.Idle({ saved: ["a"] }),
  })
    .on(
      [NotesState.Idle, NotesState.Failed],
      NotesEvent.Save,
      ({ state, event }) =>
        NotesState.Saving({ saved: state.saved, pending: event.note }),
    )
    .task(NotesState.Saving, ({ state }) => write(state.pending), {
      onSuccess: () => NotesEvent.Saved,
      onFailure: (reason) => NotesEvent.Rejected({ reason }),
    })
    .on(NotesState.Saving, NotesEvent.Saved, ({ state }) =>
      NotesState.Idle({ saved: [...state.saved, state.pending] }),
    )
    .on(NotesState.Saving, NotesEvent.Rejected, ({ state, event }) =>
      NotesState.Failed({ saved: state.saved, reason: event.reason }),
    )
    .on(NotesState.Saving, NotesEvent.Cancel, ({ state }) =>
      NotesState.Idle({ saved: state.saved }),
    )

const click = (el: Element | null) =>
  el!.dispatchEvent(new Event("click", { bubbles: true }))

/** Lets the actor run the task it just started, or the event a task sent. */
const settle = Effect.sleep(5)

/**
 * Mounts the notes view. Each write is recorded and waits for the test to
 * decide its outcome; `interrupted` counts the writes cut off.
 */
const mount = Effect.gen(function* () {
  const writes: Array<{
    readonly note: string
    readonly done: Deferred.Deferred<void, string>
  }> = []
  let interrupted = 0
  const write = Effect.fnUntraced(
    function* (note: string) {
      const done = yield* Deferred.make<void, string>()
      writes.push({ note, done })
      yield* Deferred.await(done)
    },
    Effect.onInterrupt(() => Effect.sync(() => interrupted++)),
  )
  let next = 0
  const Notes = component(() =>
    Effect.gen(function* () {
      const notes = yield* useMachine(notesMachine(write))
      const shown = notes.select((s) =>
        s._tag === "Saving" ? [...s.saved, s.pending] : s.saved,
      )
      return h.section(
        h.ul(For({ each: shown, children: (note) => h.li(note) })),
        h.p({ id: "status" }, () => {
          const s = notes.state()
          return s._tag === "Failed" ? `Failed: ${s.reason}` : s._tag
        }),
        h.button(
          {
            id: "save",
            onClick: () => notes.send.Save({ note: `n${++next}` }),
          },
          "Save",
        ),
        h.button(
          { id: "cancel", onClick: () => notes.send.Cancel() },
          "Cancel",
        ),
      )
    }),
  )
  const container = document.createElement("div")
  yield* render(Notes(), container)
  return {
    writes,
    interrupted: () => interrupted,
    save: () => click(container.querySelector("#save")),
    cancel: () => click(container.querySelector("#cancel")),
    items: () =>
      [...container.querySelectorAll("li")].map((li) => li.textContent),
    status: () => container.querySelector("#status")!.textContent,
  }
})

it.live("a click while the Saving task runs is ignored: one write", () =>
  Effect.gen(function* () {
    const view = yield* mount
    view.save()
    view.save()
    yield* settle
    view.save()
    yield* settle
    expect(view.status()).toBe("Saving")
    expect(view.writes.map((w) => w.note)).toEqual(["n1"])
    yield* Deferred.succeed(view.writes[0]!.done, undefined)
    yield* settle
    expect(view.status()).toBe("Idle")
    expect(view.items()).toEqual(["a", "n1"])
    // Back in Idle, Save starts a new write.
    view.save()
    yield* settle
    expect(view.writes.map((w) => w.note)).toEqual(["n1", "n4"])
  }).pipe(Effect.scoped),
)

it.live("leaving Saving interrupts the write", () =>
  Effect.gen(function* () {
    const view = yield* mount
    view.save()
    yield* settle
    expect(view.writes).toHaveLength(1)
    view.cancel()
    yield* settle
    expect(view.interrupted()).toBe(1)
    expect(view.status()).toBe("Idle")
    expect(view.items()).toEqual(["a"])
  }).pipe(Effect.scoped),
)

it.live("a failed write goes to Failed, which the view shows", () =>
  Effect.gen(function* () {
    const view = yield* mount
    view.save()
    yield* settle
    yield* Deferred.fail(view.writes[0]!.done, "offline")
    yield* settle
    expect(view.status()).toBe("Failed: offline")
    // Failed accepts Save again: a retry.
    view.save()
    yield* settle
    expect(view.status()).toBe("Saving")
    expect(view.writes).toHaveLength(2)
  }).pipe(Effect.scoped),
)

it.live(
  "the note being saved is shown at once and dropped when the write fails",
  () =>
    Effect.gen(function* () {
      const view = yield* mount
      view.save()
      // Before the write has even started: the send was processed synchronously.
      expect(view.items()).toEqual(["a", "n1"])
      yield* settle
      expect(view.items()).toEqual(["a", "n1"])
      yield* Deferred.fail(view.writes[0]!.done, "refused")
      yield* settle
      expect(view.items()).toEqual(["a"])
    }).pipe(Effect.scoped),
)
