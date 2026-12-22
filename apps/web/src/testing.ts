import { AppRoutes, rootRoute } from "./app-route.ts";
import { RootLayout } from "./app.ts";
import { appPages, makeAppRouterLayer } from "./app-pages.ts";
import { api } from "./lib/client.ts";
import { reloadEqualizerProfilesFromStorage } from "./lib/equalizer-profiles.ts";
import { resetHandoff } from "./lib/handoff.ts";
import { focusPlaylist } from "./lib/inspector.ts";
import { resetOfflineAccess } from "./lib/offline-access.ts";
import { applyLocale } from "./lib/locale.ts";
import { offline } from "./lib/offline.ts";
import { reloadPlayerShortcutsFromStorage } from "./lib/player-shortcuts.ts";
import { checkSleepTimer, flushQueueSave, player, reloadPlayerFromStorage } from "./lib/player.ts";
import { pluginUi, reloadPluginUiFromStorage } from "./lib/plugin-ui.ts";
import { stopRoomPlayback } from "./lib/room-playback.ts";
import { bootstrapSession, notifyAuthBroadcast, resetSession } from "./lib/session.ts";
import { reloadThemeFromStorage, theme } from "./lib/theme.ts";
import { toastsLayer } from "./lib/toast.ts";
import { syncTrackNotifications } from "./lib/track-notifications.ts";

export {
  appPages,
  applyLocale,
  AppRoutes,
  api,
  bootstrapSession,
  checkSleepTimer,
  flushQueueSave,
  makeAppRouterLayer,
  notifyAuthBroadcast,
  offline,
  player,
  pluginUi,
  RootLayout,
  rootRoute,
  theme,
  toastsLayer,
};

export { Window } from "happy-dom";
export { QueryClient } from "sigil/query";
export { Router, RouterView } from "sigil/router";
export { Scene, SceneError } from "sigil/test";
export type { Locator as SigilLocator } from "sigil/test";

export const reloadWebRuntime = async (): Promise<void> => {
  api.auth.clearCsrf();
  focusPlaylist(null);
  stopRoomPlayback();
  resetHandoff();
  resetOfflineAccess();
  resetSession();
  reloadPlayerFromStorage();
  reloadPlayerShortcutsFromStorage();
  reloadEqualizerProfilesFromStorage();
  reloadPluginUiFromStorage();
  reloadThemeFromStorage();
  syncTrackNotifications();
  await offline.refresh();
};
