import { Effect, Schema } from "effect"
import { component, For } from "sigil/render"
import { Event, Machine, State, useMachine } from "sigil/machine"
import { Port } from "sigil/port"

/**
 * A chat room behind one port. What comes in is a tagged union (someone said
 * something, someone joined); what goes out is what this user says. The
 * machine owns the room: its states listen to the port in `.spawn`, and
 * `Sending`'s task sends through it.
 */
export const Incoming = Schema.Union([
  Schema.TaggedStruct("Said", { from: Schema.String, text: Schema.String }),
  Schema.TaggedStruct("Joined", { who: Schema.String }),
])
export const Outgoing = Schema.TaggedStruct("Say", { text: Schema.String })

export const chat = Port.make({
  name: "chat",
  incoming: Incoming,
  outgoing: Outgoing,
})

const RoomState = State({
  Room: { lines: Schema.Array(Schema.String) },
  Sending: { lines: Schema.Array(Schema.String), text: Schema.String },
})
const RoomEvent = Event({
  Heard: { line: Schema.String },
  Say: { text: Schema.String },
  Sent: {},
})

export const room = Machine.make({
  name: "room",
  state: RoomState,
  event: RoomEvent,
  initial: RoomState.Room({ lines: [] }),
})
  .spawn([RoomState.Room, RoomState.Sending], ({ self }) =>
    chat.listen(self, (message) =>
      RoomEvent.Heard({
        line:
          message._tag === "Said"
            ? `${message.from}: ${message.text}`
            : `${message.who} joined`,
      }),
    ),
  )
  .on(
    [RoomState.Room, RoomState.Sending],
    RoomEvent.Heard,
    ({ state, event }) =>
      state._tag === "Room"
        ? RoomState.Room({ lines: [...state.lines, event.line] })
        : RoomState.Sending({ ...state, lines: [...state.lines, event.line] }),
  )
  .on(RoomState.Room, RoomEvent.Say, ({ state, event }) =>
    RoomState.Sending({ lines: state.lines, text: event.text }),
  )
  .task(
    RoomState.Sending,
    ({ state }) => chat.send({ _tag: "Say", text: state.text }),
    { onSuccess: () => RoomEvent.Sent },
  )
  .on(RoomState.Sending, RoomEvent.Sent, ({ state }) =>
    RoomState.Room({ lines: [...state.lines, `me: ${state.text}`] }),
  )

export const Chat = component(() =>
  Effect.gen(function* () {
    const handle = yield* useMachine(room)
    const lines = handle.select((state) => state.lines)
    let input!: HTMLInputElement
    return (
      <section>
        <ul>
          <For each={lines}>{(line) => <li>{line}</li>}</For>
        </ul>
        <input
          id="text"
          value="hello"
          ref={(el) => (input = el as HTMLInputElement)}
        />
        <button id="say" onClick={() => handle.send.Say({ text: input.value })}>
          {() => handle.state()._tag}
        </button>
      </section>
    )
  }),
)
