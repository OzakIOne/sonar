import { Schema } from "effect";
import { expect, test } from "vitest";
import {
  StoredPlayerShortcuts,
  playerActionOf,
  resolveShortcutCapture,
  shortcutAria,
  shortcutCaps,
} from "./player-shortcuts.ts";

const press = (key: string, alt = false) => ({ key, alt, ctrl: false, meta: false });
const decodeStored = Schema.decodeUnknownOption(StoredPlayerShortcuts);

test("shortcut preferences keep disabled actions and distinguish Alt from an unmodified key", () => {
  const overrides = Schema.decodeUnknownSync(StoredPlayerShortcuts)(
    '{"mute":{"key":"x","alt":true},"shuffle":null}',
  );
  expect(playerActionOf(overrides, press("X", true))).toBe("mute");
  expect(playerActionOf(overrides, press("x"))).toBeUndefined();
  expect(playerActionOf(overrides, press("m"))).toBeUndefined();
  expect(playerActionOf(overrides, press("s"))).toBeUndefined();
  expect(playerActionOf(overrides, press("ArrowRight", true))).toBe("next");
  expect(Schema.encodeSync(StoredPlayerShortcuts)(overrides)).toBe(
    '{"mute":{"key":"x","alt":true},"shuffle":null}',
  );
});

test("key labels do not turn one letter into another or into a multi-key sequence", () => {
  for (const key of ["ı", "ß"]) {
    expect(shortcutCaps(press(key))).toEqual([key]);
    expect(shortcutAria(press(key))).toBe(key);
  }
  expect(shortcutAria(press("+", true))).toBe("Alt+plus");
});

test("unsafe stored overrides cannot shadow navigation or assign the same chord twice", () => {
  for (const raw of [
    "not json",
    '{"mute":{"key":"Escape","alt":false}}',
    '{"mute":{"key":"g","alt":false}}',
    '{"mute":{"key":"s","alt":false}}',
    '{"mute":{"key":"ArrowLeft","alt":true},"previous":null}',
  ]) {
    expect(decodeStored(raw)._tag).toBe("None");
  }
});

test("capture detects default conflicts, respects explicitly disabled keys and reserves navigation", () => {
  expect(resolveShortcutCapture({ overrides: {}, action: "shuffle", press: press("M") })).toEqual({
    kind: "conflict",
    action: "mute",
  });
  expect(
    resolveShortcutCapture({ overrides: { mute: null }, action: "shuffle", press: press("M") }),
  ).toEqual({
    kind: "assigned",
    chord: { key: "m", alt: false },
  });
  for (const key of [
    "g",
    "G",
    "/",
    "j",
    "k",
    "Escape",
    "Tab",
    "Unidentified",
    "Dead",
    "ArrowDown",
  ]) {
    expect(resolveShortcutCapture({ overrides: {}, action: "mute", press: press(key) })).toEqual({
      kind: "reserved",
    });
  }
  expect(
    resolveShortcutCapture({ overrides: {}, action: "mute", press: { ...press("k"), meta: true } }),
  ).toEqual({ kind: "reserved" });
  expect(
    resolveShortcutCapture({
      overrides: { next: null },
      action: "next",
      press: press("ArrowRight", true),
    }),
  ).toMatchObject({ kind: "reserved" });
});
