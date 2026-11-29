import type { Track } from "@sonar/api-client";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { api } from "./client.ts";
import { offline } from "./offline.ts";

interface PlayerState {
  readonly queue: ReadonlyArray<Track>;
  readonly index: number;
  readonly playing: boolean;
  readonly position: number;
  readonly scrobbled: boolean;
}

const initialState: PlayerState = {
  queue: [],
  index: -1,
  playing: false,
  position: 0,
  scrobbled: false,
};

const stateAtom = Atom.make(initialState).pipe(Atom.keepAlive);

const currentOf = (state: PlayerState): Track | null => state.queue[state.index] ?? null;

const playerRegistry = AtomRegistry.make();
const folded = stateAtom.pipe(Atom.map(currentOf));
playerRegistry.mount(stateAtom);

const read = (): PlayerState => playerRegistry.get(stateAtom);

const write = (update: (state: PlayerState) => PlayerState): void => {
  playerRegistry.update(stateAtom, update);
};

const restart = (state: PlayerState, index: number): PlayerState => ({
  ...state,
  index,
  position: 0,
  scrobbled: false,
  playing: true,
});

const completeScrobble = (track: Track, value: number): void => {
  void api.scrobbles
    .create({
      trackId: track.id,
      playedAt: new Date().toISOString(),
      durationPlayedMs: Math.round(value * 1000),
      source: "pwa",
    })
    .catch(() => undefined);
};

const snapshots = (): Stream.Stream<PlayerState> =>
  AtomRegistry.toStream(playerRegistry, stateAtom);

export const player = {
  queue: (): ReadonlyArray<Track> => read().queue,
  index: (): number => read().index,
  current: (): Track | null => playerRegistry.get(folded),
  playing: (): boolean => read().playing,
  position: (): number => read().position,
  changes: snapshots,
  states: (): Stream.Stream<Track | null> => AtomRegistry.toStream(playerRegistry, folded),
};

export const playQueue = (tracks: ReadonlyArray<Track>, start: number): void => {
  write((state) => restart({ ...state, queue: [...tracks] }, start));
};

export const enqueue = (track: Track): void => {
  write((state) => ({ ...state, queue: [...state.queue, track] }));
};

export const removeAt = (position: number): void => {
  write((state) => {
    const queue = state.queue.filter((_, itemIndex) => itemIndex !== position);
    const index =
      position < state.index
        ? state.index - 1
        : position === state.index
          ? queue.length === 0
            ? -1
            : Math.max(0, state.index - 1)
          : state.index;
    if (position !== state.index && queue.length > 0) return { ...state, queue, index };
    return {
      ...restart(state, index),
      queue,
      playing: queue.length === 0 ? false : state.playing,
    };
  });
};

export const clearQueue = (): void => {
  write((state) => ({ ...state, queue: [], index: -1, position: 0, scrobbled: false }));
};

export const next = (): boolean => {
  const state = read();
  const upcoming = state.index + 1;
  if (upcoming >= state.queue.length) return false;
  write((current) => restart(current, upcoming));
  return true;
};

export const previous = (): boolean => {
  const state = read();
  const earlier = state.index - 1;
  if (earlier < 0) return false;
  write((current) => restart(current, earlier));
  return true;
};

export const setPlayingState = (value: boolean): void => {
  write((state) => (state.playing === value ? state : { ...state, playing: value }));
};

export const setPositionState = (value: number): void => {
  const state = read();
  if (state.position === value) return;
  const track = currentOf(state);
  const crossed =
    track !== null && !state.scrobbled && value >= Math.min(240, track.durationMs / 2000);
  write((current) => ({
    ...current,
    position: value,
    scrobbled: current.scrobbled || crossed,
  }));
  if (crossed) completeScrobble(track, value);
};

export const streamUrlFor = async (track: Track): Promise<string> => {
  const cached = await offline.streamUrl(track.id);
  return cached ?? api.urls.stream(track.id, { format: "aac" });
};
