import { Schema, Stream } from "effect";
import { player, type PlayerState } from "./player.ts";

export const NowPlaying = Schema.Struct({
  trackId: Schema.NullOr(Schema.String),
  playing: Schema.Boolean,
});

export type NowPlaying = typeof NowPlaying.Type;

export const nowPlayingOf = (state: PlayerState): NowPlaying => {
  const position = state.order[state.cursor];
  const track = position === undefined ? undefined : state.queue[position];
  return { trackId: track?.id ?? null, playing: track !== undefined && state.playing };
};

export const nowPlaying = (): Stream.Stream<NowPlaying> =>
  player.changes().pipe(
    Stream.map(nowPlayingOf),
    Stream.changesWith(
      (before, after) => before.trackId === after.trackId && before.playing === after.playing,
    ),
  );
