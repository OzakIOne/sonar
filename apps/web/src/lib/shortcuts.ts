import type { MessageKey } from "@sonar/i18n";
import { AppRoute } from "../app-route.ts";

export const isApple = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");

export const hasOpenDialog = (): boolean =>
  globalThis.document !== undefined && globalThis.document.querySelector("dialog[open]") !== null;

export const hasInteractiveFocus = (): boolean => {
  if (globalThis.document === undefined) return false;
  const active = globalThis.document.activeElement;
  if (active === null) return false;
  if (active.tagName === "A" || active.tagName === "BUTTON" || active.tagName === "SUMMARY") {
    return true;
  }
  const role = active.getAttribute("role");
  return role === "button" || role === "menuitem";
};

export interface Shortcut {
  readonly combos: ReadonlyArray<ReadonlyArray<string>>;
  readonly label: MessageKey;
  readonly scope?: MessageKey;
}

export const PLAYER_ACTIONS = [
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
  "escape",
] as const;

export type PlayerAction = (typeof PLAYER_ACTIONS)[number];

interface PlayerShortcut extends Shortcut {
  readonly action: PlayerAction;
  readonly key: string;
  readonly alt: boolean;
}

const plain = (options: {
  readonly action: PlayerAction;
  readonly key: string;
  readonly cap: string;
  readonly label: MessageKey;
}): PlayerShortcut => ({
  action: options.action,
  key: options.key,
  alt: false,
  combos: [[options.cap]],
  label: options.label,
});

const withAlt = (options: {
  readonly action: PlayerAction;
  readonly key: string;
  readonly cap: string;
  readonly label: MessageKey;
}): PlayerShortcut => ({
  action: options.action,
  key: options.key,
  alt: true,
  combos: [["Alt", options.cap]],
  label: options.label,
});

export const playerShortcuts: ReadonlyArray<PlayerShortcut> = [
  plain({ action: "space", key: " ", cap: "Space", label: "player.help.playPause" }),
  withAlt({ action: "previous", key: "ArrowLeft", cap: "←", label: "player.help.previous" }),
  withAlt({ action: "next", key: "ArrowRight", cap: "→", label: "player.help.next" }),
  withAlt({ action: "louder", key: "ArrowUp", cap: "↑", label: "player.help.louder" }),
  withAlt({ action: "quieter", key: "ArrowDown", cap: "↓", label: "player.help.quieter" }),
  plain({ action: "mute", key: "m", cap: "M", label: "player.help.mute" }),
  plain({ action: "shuffle", key: "s", cap: "S", label: "player.help.shuffle" }),
  plain({ action: "repeat", key: "r", cap: "R", label: "player.help.repeat" }),
  plain({ action: "rate", key: "v", cap: "V", label: "player.help.rate" }),
  plain({ action: "queue", key: "f", cap: "F", label: "player.help.queue" }),
  plain({ action: "help", key: "?", cap: "?", label: "player.help.help" }),
  plain({ action: "escape", key: "Escape", cap: "Escape", label: "player.help.close" }),
];

export const playerActionOf = (pressed: {
  readonly key: string;
  readonly alt: boolean;
}): PlayerAction | undefined =>
  playerShortcuts.find(
    (shortcut) =>
      shortcut.alt === pressed.alt &&
      (shortcut.key === pressed.key || shortcut.key === pressed.key.toLowerCase()),
  )?.action;

interface GoShortcut {
  readonly key: string;
  readonly place: MessageKey;
  readonly route: () => typeof AppRoute.Type;
  readonly paletteGoTo: boolean;
  readonly keywords?: ReadonlyArray<MessageKey>;
}

export const goShortcuts: ReadonlyArray<GoShortcut> = [
  { key: "h", place: "nav.home", route: () => AppRoute.Home(), paletteGoTo: true },
  {
    key: "l",
    place: "nav.library",
    route: () => AppRoute.Library(),
    paletteGoTo: true,
    keywords: ["nav.tracks"],
  },
  { key: "a", place: "nav.albums", route: () => AppRoute.Albums(), paletteGoTo: true },
  { key: "r", place: "nav.artists", route: () => AppRoute.Artists(), paletteGoTo: true },
  { key: "p", place: "nav.playlists", route: () => AppRoute.Playlists(), paletteGoTo: true },
  { key: "t", place: "nav.tags", route: () => AppRoute.Tags(), paletteGoTo: true },
  {
    key: "q",
    place: "nav.query",
    route: () => AppRoute.Query(),
    paletteGoTo: true,
    keywords: ["nav.queries"],
  },
  { key: "d", place: "nav.discover", route: () => AppRoute.Discover(), paletteGoTo: true },
  { key: "o", place: "nav.offline", route: () => AppRoute.Offline(), paletteGoTo: true },
  { key: "f", place: "nav.queue", route: () => AppRoute.Queue(), paletteGoTo: false },
  { key: "i", place: "nav.imports", route: () => AppRoute.Imports(), paletteGoTo: false },
  { key: "x", place: "nav.plugins", route: () => AppRoute.Plugins(), paletteGoTo: false },
  { key: "s", place: "nav.settings", route: () => AppRoute.Settings(), paletteGoTo: false },
];

export const navigationShortcuts: ReadonlyArray<Shortcut> = [
  { combos: [["Mod", "K"]], label: "player.help.palette" },
  { combos: [["/"]], label: "player.help.search" },
];

export const listShortcuts: ReadonlyArray<Shortcut> = [
  { combos: [["J"], ["↓"]], label: "player.help.rowNext" },
  { combos: [["K"], ["↑"]], label: "player.help.rowPrevious" },
  { combos: [["Enter"]], label: "player.help.rowPlay" },
  {
    combos: [
      ["Alt", "↑"],
      ["Alt", "↓"],
    ],
    label: "player.help.moveInQueue",
    scope: "nav.queue",
  },
  { combos: [["Mod", "Enter"]], label: "player.help.runQuery" },
];
