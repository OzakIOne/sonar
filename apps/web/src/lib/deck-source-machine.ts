import { Actor, Event, Machine, State } from "sigil/machine";

export const DeckSourceState = State({
  settled: {},
  awaiting: {},
  resolving: {},
});

export const DeckSourceEvents = Event({
  Settled: {},
  SourceDropped: {},
  ResolveStarted: {},
});

export const DeckSourceMachine = Machine.make({
  name: "DeckSource",
  state: DeckSourceState,
  event: DeckSourceEvents,
  initial: DeckSourceState.settled,
})
  .onAny(DeckSourceEvents.Settled, () => DeckSourceState.settled)
  .onAny(DeckSourceEvents.SourceDropped, () => DeckSourceState.awaiting)
  .onAny(DeckSourceEvents.ResolveStarted, () => DeckSourceState.resolving);

export const startDeckSourceMachine = () => Actor.make(DeckSourceMachine);
