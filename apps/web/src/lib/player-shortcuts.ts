import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, Option, Schema, Stream } from "effect";
import { hasStoredBackend, readStoredString, removeStoredKey, writeStoredString } from "./kvs.ts";
import { makeState } from "./state.ts";

const t = createTranslator("fr");

export const PlayerShortcutAction = Schema.Literals([
  "space",
  "previous",
  "next",
  "louder",
  "quieter",
  "mute",
  "shuffle",
  "repeat",
  "rate",
  "queue",
  "help",
]);
export type PlayerShortcutAction = typeof PlayerShortcutAction.Type;

const singleKey = /^.$/su;
const normalizeKey = (key: string) => (singleKey.test(key) ? key.toLowerCase() : key);

const ShortcutKey = Schema.String.check(
  Schema.isPattern(/^(?:[\p{L}\p{N}\p{P}\p{S} ]|Arrow(?:Left|Right|Up|Down))$/u),
  Schema.makeFilter((key) => key === normalizeKey(key)),
);
const ShortcutChord = Schema.Struct({ key: ShortcutKey, alt: Schema.Boolean });
type ShortcutChord = typeof ShortcutChord.Type;

const defaults = {
  space: { key: " ", alt: false, label: "player.help.playPause" },
  previous: { key: "ArrowLeft", alt: true, label: "player.help.previous" },
  next: { key: "ArrowRight", alt: true, label: "player.help.next" },
  louder: { key: "ArrowUp", alt: true, label: "player.help.louder" },
  quieter: { key: "ArrowDown", alt: true, label: "player.help.quieter" },
  mute: { key: "m", alt: false, label: "player.help.mute" },
  shuffle: { key: "s", alt: false, label: "player.help.shuffle" },
  repeat: { key: "r", alt: false, label: "player.help.repeat" },
  rate: { key: "v", alt: false, label: "player.help.rate" },
  queue: { key: "f", alt: false, label: "player.help.queue" },
  help: { key: "?", alt: false, label: "player.help.help" },
} satisfies Record<PlayerShortcutAction, ShortcutChord & { label: MessageKey }>;

export const playerShortcutLabel = (action: PlayerShortcutAction): MessageKey =>
  defaults[action].label;

const sameChord = (left: ShortcutChord, right: ShortcutChord) =>
  left.key === right.key && left.alt === right.alt;

const browserAltKey = (key: string) =>
  ["ArrowLeft", "ArrowRight", " "].includes(key) || /^[0-9]$/.test(key);

const reserved = (chord: ShortcutChord) => {
  if (chord.key.startsWith("Arrow")) return true;
  if (chord.alt) return browserAltKey(chord.key);
  return ["g", "/", "j", "k"].includes(chord.key);
};

const Overrides = Schema.Record(
  PlayerShortcutAction,
  Schema.optionalKey(Schema.NullOr(ShortcutChord)),
);
export type ShortcutOverrides = typeof Overrides.Type;

export const playerChord = (overrides: ShortcutOverrides, action: PlayerShortcutAction) =>
  overrides[action] === undefined ? defaults[action] : overrides[action];

export const isDefaultPlayerShortcut = (
  overrides: ShortcutOverrides,
  action: PlayerShortcutAction,
): boolean => {
  const chord = playerChord(overrides, action);
  return chord !== null && sameChord(chord, defaults[action]);
};

const conflictOf = (options: {
  readonly overrides: ShortcutOverrides;
  readonly action: PlayerShortcutAction;
  readonly chord: ShortcutChord;
}) =>
  PlayerShortcutAction.literals.find((other) => {
    if (other === options.action) return false;
    const chord = playerChord(options.overrides, other);
    return chord !== null && sameChord(chord, options.chord);
  });

export const StoredPlayerShortcuts = Schema.fromJsonString(
  Overrides.check(
    Schema.makeFilter((overrides) =>
      PlayerShortcutAction.literals.every((action) => {
        const chord = playerChord(overrides, action);
        return (
          chord === null ||
          ((!reserved(chord) || sameChord(defaults[action], chord)) &&
            conflictOf({ overrides, action, chord }) === undefined)
        );
      }),
    ),
  ),
);
const decodeStored = Schema.decodeUnknownOption(StoredPlayerShortcuts);
const encodeStored = Schema.encodeSync(StoredPlayerShortcuts);
const storageKey = "sonar.player.shortcuts";

const readStored = (fallback: ShortcutOverrides): ShortcutOverrides => {
  if (!hasStoredBackend()) return fallback;
  return Option.getOrElse(decodeStored(readStoredString(storageKey)), () => ({}));
};

const state = makeState(readStored({}));
let writeFailed = false;
const currentOverrides = () => (writeFailed ? state.get() : readStored(state.get()));

export const playerShortcutPreferences = { get: state.get, changes: state.changes() };

export const syncPlayerShortcuts = Stream.unwrap(
  Effect.sync(() => {
    if (typeof window === "undefined") return Stream.empty;
    return Stream.fromEventListener<Event>(window, "storage").pipe(
      Stream.filter(
        (event) =>
          event instanceof StorageEvent && (event.key === null || event.key === storageKey),
      ),
      Stream.tap(() => Effect.sync(() => state.set(currentOverrides()))),
      Stream.drain,
    );
  }),
);

const save = (overrides: ShortcutOverrides): void => {
  state.set(overrides);
  const ok =
    Object.keys(overrides).length === 0
      ? removeStoredKey(storageKey)
      : writeStoredString(storageKey, encodeStored(overrides));
  writeFailed = !ok;
};

export const reloadPlayerShortcutsFromStorage = (): void => {
  writeFailed = false;
  state.set(readStored({}));
};

export const restorePlayerShortcuts = (): void => save({});
export const disablePlayerShortcut = (action: PlayerShortcutAction): void =>
  save({ ...currentOverrides(), [action]: null });

type EnableResult =
  | { readonly kind: "enabled" }
  | { readonly kind: "conflict"; readonly action: PlayerShortcutAction };

export const enablePlayerShortcut = (action: PlayerShortcutAction): EnableResult => {
  const overrides = currentOverrides();
  const conflict = conflictOf({ overrides, action, chord: defaults[action] });
  if (conflict !== undefined) return { kind: "conflict", action: conflict };
  const next = { ...overrides };
  delete next[action];
  save(next);
  return { kind: "enabled" };
};

export const ShortcutPress = Schema.Struct({
  key: Schema.String,
  alt: Schema.Boolean,
  ctrl: Schema.Boolean,
  meta: Schema.Boolean,
});
type ShortcutPress = typeof ShortcutPress.Type;

export const keepsBrowserDefault = (press: ShortcutPress): boolean => {
  if (press.ctrl || press.meta) return press.alt || normalizeKey(press.key) !== "k";
  return (press.alt && browserAltKey(press.key)) || /^F\d+$/.test(press.key);
};

type CaptureResult =
  | { readonly kind: "reserved" }
  | { readonly kind: "conflict"; readonly action: PlayerShortcutAction }
  | { readonly kind: "assigned"; readonly chord: ShortcutChord };
const isChord = Schema.is(ShortcutChord);

export const resolveShortcutCapture = (options: {
  readonly overrides: ShortcutOverrides;
  readonly action: PlayerShortcutAction;
  readonly press: ShortcutPress;
}): CaptureResult => {
  const chord = { key: normalizeKey(options.press.key), alt: options.press.alt };
  if (options.press.ctrl || options.press.meta || !isChord(chord) || reserved(chord)) {
    return { kind: "reserved" };
  }
  const conflict = conflictOf({ ...options, chord });
  if (conflict !== undefined) return { kind: "conflict", action: conflict };
  return { kind: "assigned", chord };
};

export const assignPlayerShortcut = (options: {
  readonly action: PlayerShortcutAction;
  readonly press: ShortcutPress;
}) => {
  const overrides = currentOverrides();
  const result = resolveShortcutCapture({ ...options, overrides });
  if (result.kind === "assigned") save({ ...overrides, [options.action]: result.chord });
  return result;
};

export const playerActionOf = (overrides: ShortcutOverrides, press: ShortcutChord) => {
  const normalized = { key: normalizeKey(press.key), alt: press.alt };
  return PlayerShortcutAction.literals.find((action) => {
    const chord = playerChord(overrides, action);
    return chord !== null && sameChord(chord, normalized);
  });
};

const caps = new Map([
  [" ", t("player.key.space")],
  ["ArrowLeft", "←"],
  ["ArrowRight", "→"],
  ["ArrowUp", "↑"],
  ["ArrowDown", "↓"],
]);

const keyCap = (key: string): string => {
  const upper = key.toUpperCase();
  return singleKey.test(upper) && upper.toLowerCase() === key ? upper : key;
};

export const shortcutCaps = (chord: ShortcutChord): ReadonlyArray<string> => {
  const cap = caps.get(chord.key) ?? keyCap(chord.key);
  return chord.alt ? ["Alt", cap] : [cap];
};

export const shortcutAria = (chord: ShortcutChord | null): string | undefined => {
  if (chord === null) return undefined;
  const key = chord.key === " " ? "Space" : chord.key === "+" ? "plus" : keyCap(chord.key);
  return chord.alt ? `Alt+${key}` : key;
};
