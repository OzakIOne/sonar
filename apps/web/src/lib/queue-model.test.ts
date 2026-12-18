import { describe, expect, test } from "vitest";
import type { CompactTrack } from "./compact-track.ts";
import {
  appendTrack,
  currentTrackOf,
  insertNextTrack,
  movedBlockInPlayOrder,
  naturalNextCursor,
  removeTrack,
  reshuffled,
  startingOrder,
  steppedCursor,
  trackEndOutcome,
  type QueueModel,
} from "./queue-model.ts";

const track = (id: string): CompactTrack => ({
  id,
  title: id,
  albumId: "album",
  albumTitle: "Album",
  coverId: null,
  artists: [],
  durationMs: 1000,
});

const idsInPlayOrder = (model: QueueModel): ReadonlyArray<string> =>
  model.order.map((index) => model.queue[index]?.id ?? "?");

const abc: QueueModel = {
  queue: [track("a"), track("b"), track("c")],
  order: [0, 1, 2],
  cursor: 1,
};
const empty: QueueModel = { queue: [], order: [], cursor: -1 };

describe("adding tracks", () => {
  test("starts playback when the queue was empty", () => {
    const edit = appendTrack({ model: empty, track: track("x") });
    expect(edit.startsPlayback).toBe(true);
    expect(edit.model).toEqual({ queue: [track("x")], order: [0], cursor: 0 });
  });

  test("appends at the end of the play order", () => {
    const edit = appendTrack({ model: abc, track: track("x") });
    expect(edit.startsPlayback).toBe(false);
    expect(idsInPlayOrder(edit.model)).toEqual(["a", "b", "c", "x"]);
    expect(edit.model.cursor).toBe(1);
  });

  test("inserts right after the current track", () => {
    const edit = insertNextTrack({ model: abc, track: track("x") });
    expect(idsInPlayOrder(edit.model)).toEqual(["a", "b", "x", "c"]);
    expect(currentTrackOf(edit.model)?.id).toBe("b");
  });
});

describe("removing tracks", () => {
  test("ignores positions outside the queue", () => {
    expect(removeTrack({ model: abc, position: 3 })).toEqual({ kind: "unchanged" });
    expect(removeTrack({ model: abc, position: -1 })).toEqual({ kind: "unchanged" });
  });

  test("reports an emptied queue", () => {
    const single: QueueModel = { queue: [track("a")], order: [0], cursor: 0 };
    expect(removeTrack({ model: single, position: 0 })).toEqual({ kind: "emptied" });
  });

  test("keeps the current track when removing an earlier one", () => {
    const removal = removeTrack({ model: abc, position: 0 });
    expect(removal.kind).toBe("kept-current");
    if (removal.kind !== "kept-current") return;
    expect(currentTrackOf(removal.model)?.id).toBe("b");
    expect(idsInPlayOrder(removal.model)).toEqual(["b", "c"]);
  });

  test("moves to the following track when removing the current one", () => {
    const removal = removeTrack({ model: abc, position: 1 });
    expect(removal.kind).toBe("removed-current");
    if (removal.kind !== "removed-current") return;
    expect(currentTrackOf(removal.model)?.id).toBe("c");
  });

  test("falls back to the new last track when removing the current last one", () => {
    const removal = removeTrack({ model: { ...abc, cursor: 2 }, position: 2 });
    if (removal.kind !== "removed-current") throw new Error(removal.kind);
    expect(currentTrackOf(removal.model)?.id).toBe("b");
  });
});

describe("stepping", () => {
  test("steps forward and back inside the queue", () => {
    expect(steppedCursor({ model: abc, direction: "next", repeat: "off" })).toBe(2);
    expect(steppedCursor({ model: abc, direction: "previous", repeat: "off" })).toBe(0);
  });

  test("stops at the edges unless repeating all", () => {
    const last = { ...abc, cursor: 2 };
    const first = { ...abc, cursor: 0 };
    expect(steppedCursor({ model: last, direction: "next", repeat: "off" })).toBeNull();
    expect(steppedCursor({ model: last, direction: "next", repeat: "all" })).toBe(0);
    expect(steppedCursor({ model: first, direction: "previous", repeat: "one" })).toBeNull();
    expect(steppedCursor({ model: first, direction: "previous", repeat: "all" })).toBe(2);
    expect(steppedCursor({ model: empty, direction: "next", repeat: "all" })).toBeNull();
  });

  test("natural advance honours repeat one and single-track repeat all", () => {
    expect(naturalNextCursor({ model: abc, repeat: "one" })).toBeNull();
    expect(naturalNextCursor({ model: { ...abc, cursor: 2 }, repeat: "all" })).toBe(0);
    const single: QueueModel = { queue: [track("a")], order: [0], cursor: 0 };
    expect(naturalNextCursor({ model: single, repeat: "all" })).toBeNull();
  });
});

describe("ordering", () => {
  test("clamps the start of a new queue", () => {
    expect(startingOrder({ length: 3, start: 9, shuffle: false })).toEqual({
      order: [0, 1, 2],
      cursor: 2,
    });
    expect(startingOrder({ length: 0, start: 4, shuffle: false })).toEqual({
      order: [],
      cursor: 0,
    });
  });

  test("shuffles with the chosen track first", () => {
    const shuffled = startingOrder({ length: 5, start: 3, shuffle: true });
    expect(shuffled.cursor).toBe(0);
    expect(shuffled.order[0]).toBe(3);
    expect([...shuffled.order].toSorted((left, right) => left - right)).toEqual([0, 1, 2, 3, 4]);
  });

  test("keeps the current track across a shuffle round trip", () => {
    const on = { ...abc, ...reshuffled({ model: abc, shuffle: true }) };
    expect(currentTrackOf(on)?.id).toBe("b");
    const off = { ...on, ...reshuffled({ model: on, shuffle: false }) };
    expect(off).toEqual(abc);
  });

  test("rewrites the queue when moving outside shuffle", () => {
    const moved = movedBlockInPlayOrder({
      model: abc,
      shuffle: false,
      from: [0],
      target: 2,
      side: "after",
    });
    expect(moved?.queue.map((item) => item.id)).toEqual(["b", "c", "a"]);
    expect(moved?.order).toEqual([0, 1, 2]);
    expect(moved === null ? null : currentTrackOf(moved)?.id).toBe("b");
  });

  test("only reorders play order while shuffled", () => {
    const moved = movedBlockInPlayOrder({
      model: abc,
      shuffle: true,
      from: [0],
      target: 2,
      side: "after",
    });
    expect(moved?.queue).toBe(abc.queue);
    expect(moved === null ? [] : idsInPlayOrder(moved)).toEqual(["b", "c", "a"]);
  });

  test("rejects out-of-range or no-op moves", () => {
    expect(
      movedBlockInPlayOrder({ model: abc, shuffle: false, from: [1], target: 1, side: "after" }),
    ).toBeNull();
    expect(
      movedBlockInPlayOrder({ model: abc, shuffle: false, from: [0], target: 3, side: "after" }),
    ).toBeNull();
  });
});

describe("moving a selection as one block", () => {
  const abcde: QueueModel = {
    queue: [track("a"), track("b"), track("c"), track("d"), track("e")],
    order: [0, 1, 2, 3, 4],
    cursor: 0,
  };

  test("gathers scattered tracks right after the current one, keeping their order", () => {
    const moved = movedBlockInPlayOrder({
      model: abcde,
      shuffle: false,
      from: [4, 2],
      target: 0,
      side: "after",
    });
    expect(moved === null ? [] : idsInPlayOrder(moved)).toEqual(["a", "c", "e", "b", "d"]);
    expect(moved === null ? null : currentTrackOf(moved)?.id).toBe("a");
  });

  test("drops a block before or after another row", () => {
    const before = movedBlockInPlayOrder({
      model: abcde,
      shuffle: false,
      from: [1, 2],
      target: 4,
      side: "before",
    });
    const after = movedBlockInPlayOrder({
      model: abcde,
      shuffle: false,
      from: [1, 2],
      target: 4,
      side: "after",
    });
    expect(before === null ? [] : idsInPlayOrder(before)).toEqual(["a", "d", "b", "c", "e"]);
    expect(after === null ? [] : idsInPlayOrder(after)).toEqual(["a", "d", "e", "b", "c"]);
  });

  test("follows the current track and only reorders play order while shuffled", () => {
    const shuffled: QueueModel = { ...abcde, cursor: 2 };
    const moved = movedBlockInPlayOrder({
      model: shuffled,
      shuffle: true,
      from: [0, 1],
      target: 4,
      side: "after",
    });
    expect(moved?.queue).toBe(abcde.queue);
    expect(moved === null ? [] : idsInPlayOrder(moved)).toEqual(["c", "d", "e", "a", "b"]);
    expect(moved === null ? null : currentTrackOf(moved)?.id).toBe("c");
  });

  test("rejects a target inside the block, an empty block and a no-op", () => {
    const side: "before" | "after" = "after";
    const base = { model: abcde, shuffle: false, side };
    expect(movedBlockInPlayOrder({ ...base, from: [1, 2], target: 2 })).toBeNull();
    expect(movedBlockInPlayOrder({ ...base, from: [9], target: 0 })).toBeNull();
    expect(movedBlockInPlayOrder({ ...base, from: [1, 2], target: 0 })).toBeNull();
  });
});

describe("track end", () => {
  test("follows repeat mode at the end of the queue", () => {
    const last = { ...abc, cursor: 2 };
    expect(trackEndOutcome({ model: abc, repeat: "off" })).toEqual({ kind: "move", cursor: 2 });
    expect(trackEndOutcome({ model: abc, repeat: "one" })).toEqual({ kind: "restart" });
    expect(trackEndOutcome({ model: last, repeat: "off" })).toEqual({ kind: "stop" });
    expect(trackEndOutcome({ model: last, repeat: "all" })).toEqual({ kind: "move", cursor: 0 });
    expect(trackEndOutcome({ model: empty, repeat: "all" })).toEqual({ kind: "stop" });
  });

  test("restarts a single track on repeat all", () => {
    const single: QueueModel = { queue: [track("a")], order: [0], cursor: 0 };
    expect(trackEndOutcome({ model: single, repeat: "all" })).toEqual({ kind: "restart" });
  });
});
