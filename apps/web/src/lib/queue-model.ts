import type { CompactTrack } from "./compact-track.ts";
import { identityOrder, shuffledOrder } from "./player-storage.ts";
import type { RepeatMode } from "./player-storage.ts";

export interface QueueModel {
  readonly queue: ReadonlyArray<CompactTrack>;
  readonly order: ReadonlyArray<number>;
  readonly cursor: number;
}

export interface QueueEdit {
  readonly model: QueueModel;
  readonly startsPlayback: boolean;
}

export type QueueRemoval =
  | { readonly kind: "unchanged" }
  | { readonly kind: "emptied" }
  | { readonly kind: "kept-current"; readonly model: QueueModel }
  | { readonly kind: "removed-current"; readonly model: QueueModel };

export const queueIndexOf = (model: QueueModel): number => model.order[model.cursor] ?? -1;

export const currentTrackOf = (model: QueueModel): CompactTrack | null =>
  model.queue[queueIndexOf(model)] ?? null;

export const trackAtCursor = (input: {
  readonly model: QueueModel;
  readonly cursor: number;
}): CompactTrack | null => input.model.queue[input.model.order[input.cursor] ?? -1] ?? null;

export const startingOrder = (input: {
  readonly length: number;
  readonly start: number;
  readonly shuffle: boolean;
}): { readonly order: ReadonlyArray<number>; readonly cursor: number } => {
  const last = Math.max(input.length - 1, 0);
  const first = Math.min(Math.max(input.start, 0), last);
  if (input.shuffle) return { order: shuffledOrder(input.length, first), cursor: 0 };
  return { order: identityOrder(input.length), cursor: first };
};

const withAppended = (input: {
  readonly model: QueueModel;
  readonly track: CompactTrack;
  readonly placeInOrder: (order: ReadonlyArray<number>, appended: number) => ReadonlyArray<number>;
}): QueueEdit => {
  const queue = [...input.model.queue, input.track];
  const appended = queue.length - 1;
  if (input.model.order.length === 0) {
    return { model: { queue, order: [appended], cursor: 0 }, startsPlayback: true };
  }
  return {
    model: { ...input.model, queue, order: input.placeInOrder(input.model.order, appended) },
    startsPlayback: false,
  };
};

export const appendTrack = (input: {
  readonly model: QueueModel;
  readonly track: CompactTrack;
}): QueueEdit =>
  withAppended({ ...input, placeInOrder: (order, appended) => [...order, appended] });

export const insertNextTrack = (input: {
  readonly model: QueueModel;
  readonly track: CompactTrack;
}): QueueEdit =>
  withAppended({
    ...input,
    placeInOrder: (order, appended) => [
      ...order.slice(0, input.model.cursor + 1),
      appended,
      ...order.slice(input.model.cursor + 1),
    ],
  });

export const removeTrack = (input: {
  readonly model: QueueModel;
  readonly position: number;
}): QueueRemoval => {
  const { model, position } = input;
  if (position < 0 || position >= model.queue.length) return { kind: "unchanged" };
  const queue = model.queue.filter((_, index) => index !== position);
  if (queue.length === 0) return { kind: "emptied" };
  const order = model.order
    .filter((index) => index !== position)
    .map((index) => (index > position ? index - 1 : index));
  const current = queueIndexOf(model);
  if (current === position) {
    return {
      kind: "removed-current",
      model: { queue, order, cursor: Math.min(model.cursor, order.length - 1) },
    };
  }
  const shiftedCurrent = current - (position < current ? 1 : 0);
  return {
    kind: "kept-current",
    model: { queue, order, cursor: Math.max(order.indexOf(shiftedCurrent), 0) },
  };
};

export const steppedCursor = (input: {
  readonly model: QueueModel;
  readonly direction: "next" | "previous";
  readonly repeat: RepeatMode;
}): number | null => {
  const length = input.model.order.length;
  if (length === 0) return null;
  const candidate = input.model.cursor + (input.direction === "next" ? 1 : -1);
  if (candidate >= 0 && candidate < length) return candidate;
  if (input.repeat !== "all") return null;
  return input.direction === "next" ? 0 : length - 1;
};

export const naturalNextCursor = (input: {
  readonly model: QueueModel;
  readonly repeat: RepeatMode;
}): number | null => {
  const length = input.model.order.length;
  if (length === 0 || input.repeat === "one") return null;
  if (input.model.cursor + 1 < length) return input.model.cursor + 1;
  if (input.repeat === "all" && length > 1) return 0;
  return null;
};

export const reshuffled = (input: {
  readonly model: QueueModel;
  readonly shuffle: boolean;
}): Pick<QueueModel, "order" | "cursor"> => {
  const current = queueIndexOf(input.model);
  if (input.shuffle) return { order: shuffledOrder(input.model.queue.length, current), cursor: 0 };
  return { order: identityOrder(input.model.queue.length), cursor: current };
};

const withPlayOrder = (input: {
  readonly model: QueueModel;
  readonly shuffle: boolean;
  readonly playOrder: ReadonlyArray<number>;
}): QueueModel => {
  const { model, playOrder } = input;
  const cursor = playOrder.indexOf(queueIndexOf(model));
  if (input.shuffle) return { ...model, order: playOrder, cursor };
  const queue = playOrder.flatMap((index) => {
    const track = model.queue[index];
    return track === undefined ? [] : [track];
  });
  return { queue, order: identityOrder(queue.length), cursor };
};

export const movedBlockInPlayOrder = (input: {
  readonly model: QueueModel;
  readonly shuffle: boolean;
  readonly from: ReadonlyArray<number>;
  readonly target: number;
  readonly side: "before" | "after";
}): QueueModel | null => {
  const { model } = input;
  const moving = new Set(input.from.filter((index) => index >= 0 && index < model.order.length));
  const anchor = model.order[input.target];
  if (moving.size === 0 || anchor === undefined || moving.has(input.target)) return null;
  const block = model.order.filter((_, index) => moving.has(index));
  const rest = model.order.filter((_, index) => !moving.has(index));
  const insertAt = rest.indexOf(anchor) + (input.side === "after" ? 1 : 0);
  const playOrder = [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
  if (playOrder.every((index, position) => index === model.order[position])) return null;
  return withPlayOrder({ model, shuffle: input.shuffle, playOrder });
};

export type TrackEndOutcome =
  | { readonly kind: "stop" }
  | { readonly kind: "restart" }
  | { readonly kind: "move"; readonly cursor: number };

export const trackEndOutcome = (input: {
  readonly model: QueueModel;
  readonly repeat: RepeatMode;
}): TrackEndOutcome => {
  const length = input.model.order.length;
  if (length === 0) return { kind: "stop" };
  if (input.repeat === "one") return { kind: "restart" };
  if (input.model.cursor + 1 < length) return { kind: "move", cursor: input.model.cursor + 1 };
  if (input.repeat !== "all") return { kind: "stop" };
  if (length === 1) return { kind: "restart" };
  return { kind: "move", cursor: 0 };
};
