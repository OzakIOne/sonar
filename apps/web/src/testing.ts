import { AppRoute } from "./app-route.ts";
import { App } from "./app.ts";
import { api } from "./lib/client.ts";
import { resetHandoff } from "./lib/handoff.ts";
import { focusPlaylist } from "./lib/inspector.ts";
import { resetOfflineAccess } from "./lib/offline-access.ts";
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
  App,
  AppRoute,
  api,
  bootstrapSession,
  checkSleepTimer,
  flushQueueSave,
  notifyAuthBroadcast,
  offline,
  player,
  pluginUi,
  theme,
  toastsLayer,
};

export const reloadWebRuntime = async (): Promise<void> => {
  api.auth.clearCsrf();
  focusPlaylist(null);
  stopRoomPlayback();
  resetHandoff();
  resetOfflineAccess();
  resetSession();
  reloadPlayerFromStorage();
  reloadPlayerShortcutsFromStorage();
  reloadPluginUiFromStorage();
  reloadThemeFromStorage();
  syncTrackNotifications();
  await offline.refresh();
};
