import { AUTOPLAY_SIMILAR_LIMIT, autoplaySeeds, freshCandidates } from "./autoplay.ts";
import { api } from "./client.ts";
import type { PlayableTrack } from "./compact-track.ts";

interface ExtendableQueue {
  readonly queue: ReadonlyArray<{ readonly id: string }>;
  readonly order: ReadonlyArray<number>;
}

const playOrderIds = (state: ExtendableQueue): ReadonlyArray<string> =>
  state.order.flatMap((index) => {
    const track = state.queue[index];
    return track === undefined ? [] : [track.id];
  });

const tailOf = (state: ExtendableQueue): string | undefined =>
  state.queue[state.order[state.order.length - 1] ?? -1]?.id;

export const createAutoplayExtender = <State extends ExtendableQueue>(dependencies: {
  readonly read: () => State;
  readonly wantsMoreTracks: (state: State) => boolean;
  readonly blocked: () => boolean;
  readonly append: (tracks: ReadonlyArray<PlayableTrack>) => void;
}) => {
  let attempt: { readonly queue: State["queue"]; readonly tail: string } | null = null;
  let inFlight = false;

  const extendQueue = async (seeds: ReadonlyArray<string>, tail: string): Promise<void> => {
    for (const seed of seeds) {
      const similar = await api.library
        .similarTracks(seed, { limit: AUTOPLAY_SIMILAR_LIMIT })
        .catch(() => null);
      if (similar === null) return;
      const state = dependencies.read();
      if (!dependencies.wantsMoreTracks(state) || tailOf(state) !== tail) {
        attempt = null;
        return;
      }
      const fresh = freshCandidates({
        queuedIds: new Set(state.queue.map((track) => track.id)),
        candidates: similar.items,
      });
      if (fresh.length === 0) continue;
      dependencies.append(fresh);
      return;
    }
  };

  const maybeExtend = (state: State): void => {
    if (dependencies.blocked() || inFlight || !dependencies.wantsMoreTracks(state)) return;
    const tail = tailOf(state);
    if (tail === undefined) return;
    if (attempt !== null && attempt.queue === state.queue && attempt.tail === tail) return;
    attempt = { queue: state.queue, tail };
    inFlight = true;
    void extendQueue(autoplaySeeds(playOrderIds(state)), tail).finally(() => {
      inFlight = false;
      maybeExtend(dependencies.read());
    });
  };

  const reset = (): void => {
    attempt = null;
    inFlight = false;
  };

  return { maybeExtend, reset };
};
