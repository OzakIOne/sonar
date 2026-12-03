import { Schema } from "effect";

export const MoveDirection = Schema.Literals(["up", "down"]);

export const PlaylistMove = Schema.Struct({
  trackId: Schema.String,
  neighborId: Schema.String,
  direction: MoveDirection,
  destination: Schema.Number,
  lower: Schema.NullOr(Schema.Number),
  upper: Schema.NullOr(Schema.Number),
  tailOffset: Schema.NullOr(Schema.Number),
});

type Positioned = { readonly trackId: string; readonly position: number };

export const planPlaylistMove = (input: {
  readonly items: ReadonlyArray<Positioned>;
  readonly total: number;
  readonly trackId: string;
  readonly direction: typeof MoveDirection.Type;
}): typeof PlaylistMove.Type | null => {
  const index = input.items.findIndex((item) => item.trackId === input.trackId);
  if (index < 0) return null;
  const destination = input.direction === "up" ? index - 1 : index + 1;
  const neighbor = input.items[destination];
  if (neighbor === undefined) return null;
  const up = input.direction === "up";
  return {
    trackId: input.trackId,
    neighborId: neighbor.trackId,
    direction: input.direction,
    destination,
    lower: up ? (input.items[destination - 1]?.position ?? null) : neighbor.position,
    upper: up ? neighbor.position : (input.items[destination + 1]?.position ?? null),
    tailOffset:
      !up && destination + 1 === input.items.length && input.total > input.items.length
        ? destination
        : null,
  };
};

export const positionBetween = (bounds: {
  readonly lower: number | null;
  readonly upper: number | null;
}): number | null => {
  const { lower, upper } = bounds;
  if (lower === null) {
    if (upper === null) return null;
    const position = upper - 1;
    return Number.isFinite(position) && position < upper ? position : null;
  }
  if (upper === null) {
    const position = lower + 1;
    return Number.isFinite(position) && lower < position && position + 1 > position
      ? position
      : null;
  }
  if (!Number.isFinite(lower) || !Number.isFinite(upper)) return null;
  const position = lower < 0 && upper > 0 ? (lower + upper) / 2 : lower + (upper - lower) / 2;
  return lower < position && position < upper ? position : null;
};
