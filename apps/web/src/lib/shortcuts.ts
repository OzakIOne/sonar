import type { MessageKey } from "@sonar/i18n";
import {
  albumsRoute,
  artistsRoute,
  discoverRoute,
  historyRoute,
  homeRoute,
  importsRoute,
  libraryRoute,
  offlineRoute,
  playlistsRoute,
  pluginsRoute,
  queryRoute,
  queueRoute,
  releasesRoute,
  settingsRoute,
  tagsRoute,
} from "../app-route.ts";

export type GoRoute =
  | typeof homeRoute
  | typeof libraryRoute
  | typeof albumsRoute
  | typeof artistsRoute
  | typeof tagsRoute
  | typeof queryRoute;

export const isApple = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");

export const hasOpenDialog = (): boolean =>
  globalThis.document !== undefined &&
  globalThis.document.querySelector(
    "dialog[open], [aria-modal='true']:not([data-state='closed']), [role='menu']",
  ) !== null;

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

interface GoShortcut {
  readonly key: string;
  readonly place: MessageKey;
  readonly route: GoRoute;
  readonly paletteGoTo: boolean;
  readonly keywords?: ReadonlyArray<MessageKey>;
}

export const goShortcuts: ReadonlyArray<GoShortcut> = [
  { key: "h", place: "nav.home", route: homeRoute, paletteGoTo: true },
  {
    key: "l",
    place: "nav.library",
    route: libraryRoute,
    paletteGoTo: true,
    keywords: ["nav.tracks"],
  },
  { key: "a", place: "nav.albums", route: albumsRoute, paletteGoTo: true },
  { key: "r", place: "nav.artists", route: artistsRoute, paletteGoTo: true },
  { key: "p", place: "nav.playlists", route: playlistsRoute, paletteGoTo: true },
  { key: "t", place: "nav.tags", route: tagsRoute, paletteGoTo: true },
  {
    key: "q",
    place: "nav.query",
    route: queryRoute,
    paletteGoTo: true,
    keywords: ["nav.queries"],
  },
  { key: "d", place: "nav.discover", route: discoverRoute, paletteGoTo: true },
  { key: "n", place: "nav.releases", route: releasesRoute, paletteGoTo: true },
  { key: "o", place: "nav.offline", route: offlineRoute, paletteGoTo: true },
  { key: "f", place: "nav.queue", route: queueRoute, paletteGoTo: false },
  { key: "e", place: "nav.history", route: historyRoute, paletteGoTo: true },
  { key: "i", place: "nav.imports", route: importsRoute, paletteGoTo: false },
  { key: "x", place: "nav.plugins", route: pluginsRoute, paletteGoTo: false },
  { key: "s", place: "nav.settings", route: settingsRoute, paletteGoTo: false },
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
