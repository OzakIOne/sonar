import { expect, test } from "vitest";
import { RecentSearchAction, updateRecentSearches } from "./recent-searches.ts";

const fixture = () => {
  const values = new Map<string, string>();
  const storage = () => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  });
  return {
    values,
    update: (action: typeof RecentSearchAction.Type, userId = "owner") =>
      updateRecentSearches({ storage, userId, action }),
  };
};

test("stores at most eight distinct, most-recent-first terms with the latest spelling", () => {
  const { update } = fixture();
  update({ _tag: "Record", term: "  Écho " });
  for (let index = 1; index <= 8; index += 1) {
    update({ _tag: "Record", term: `Track ${index}` });
  }
  expect(update({ _tag: "Read" })).toEqual([
    "Track 8",
    "Track 7",
    "Track 6",
    "Track 5",
    "Track 4",
    "Track 3",
    "Track 2",
    "Track 1",
  ]);
  update({ _tag: "Record", term: " Écho " });
  update({ _tag: "Record", term: " e\u0301CHO " });
  expect(update({ _tag: "Record", term: " \t " })).toEqual([
    "e\u0301CHO",
    "Track 8",
    "Track 7",
    "Track 6",
    "Track 5",
    "Track 4",
    "Track 3",
    "Track 2",
  ]);
});

test("isolates and clears storage by account", () => {
  const { update } = fixture();
  update({ _tag: "Record", term: "Owner term" });
  expect(update({ _tag: "Read" }, "member")).toEqual([]);
  update({ _tag: "Record", term: "Member term" }, "member");
  expect(update({ _tag: "Clear" })).toEqual([]);
  expect(update({ _tag: "Read" })).toEqual([]);
  expect(update({ _tag: "Read" }, "member")).toEqual(["Member term"]);
});

test("ignores malformed JSON and mixed-type payloads, and repairs on next record", () => {
  const { update, values } = fixture();
  update({ _tag: "Record", term: "Initial" });
  for (const key of values.keys()) {
    values.set(key, "[");
    expect(update({ _tag: "Read" })).toEqual([]);
    values.set(key, '["valid string", 42]');
    expect(update({ _tag: "Read" })).toEqual([]);
    values.set(key, '[" Echo ", "  ", "echo", "next"]');
    expect(update({ _tag: "Read" })).toEqual(["Echo", "next"]);
    values.set(key, "{}");
  }
  expect(update({ _tag: "Record", term: "Recovered" })).toEqual(["Recovered"]);
});

test("read and write failures degrade to empty history; failed deletion is distinct", () => {
  const denied = () => {
    throw new DOMException("Denied", "SecurityError");
  };
  const run = (
    storage: Parameters<typeof updateRecentSearches>[0]["storage"],
    action: typeof RecentSearchAction.Type,
  ) => updateRecentSearches({ storage, userId: "owner", action });
  const blocked = () => ({ getItem: denied, setItem: denied, removeItem: denied });
  expect(run(denied, { _tag: "Read" })).toEqual([]);
  expect(run(blocked, { _tag: "Read" })).toEqual([]);
  expect(
    run(() => ({ ...blocked(), getItem: () => null }), { _tag: "Record", term: "Echo" }),
  ).toEqual([]);
  expect(run(blocked, { _tag: "Clear" })).toBeUndefined();
});
