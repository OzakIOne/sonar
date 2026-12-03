import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { api } from "./client.ts";
import type { CompactTrack } from "./compact-track.ts";
import { makeState } from "./state.ts";

export const NotificationPermissionState = Schema.Literals([
  "default",
  "granted",
  "denied",
  "unsupported",
]);
export type NotificationPermissionState = typeof NotificationPermissionState.Type;

export const TrackNotificationsState = Schema.Struct({
  enabled: Schema.Boolean,
  permission: NotificationPermissionState,
});
export type TrackNotificationsState = typeof TrackNotificationsState.Type;

const STORAGE_KEY = "sonar.player.track-notifications";
const NOTIFICATION_TAG = "sonar-now-playing";

const notificationApi = (): typeof Notification | undefined =>
  typeof Notification === "undefined" ? undefined : Notification;

const readPermission = (): NotificationPermissionState => {
  const ctor = notificationApi();
  if (ctor === undefined) return "unsupported";
  if (ctor.permission === "granted" || ctor.permission === "denied") return ctor.permission;
  return "default";
};

const readStoredEnabled = (): boolean => {
  try {
    return globalThis.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
};

const writeStoredEnabled = (enabled: boolean): void => {
  try {
    if (enabled) globalThis.localStorage.setItem(STORAGE_KEY, "true");
    else globalThis.localStorage.removeItem(STORAGE_KEY);
  } catch {
    return;
  }
};

const currentSnapshot = (): TrackNotificationsState => {
  const permission = readPermission();
  return {
    enabled: permission === "granted" && readStoredEnabled(),
    permission,
  };
};

const state = makeState<TrackNotificationsState>(currentSnapshot());

export const syncTrackNotifications = (): TrackNotificationsState => {
  const next = currentSnapshot();
  const prev = state.get();
  if (prev.enabled !== next.enabled || prev.permission !== next.permission) state.set(next);
  return next;
};

export const enableTrackNotifications = async (): Promise<TrackNotificationsState> => {
  const ctor = notificationApi();
  if (ctor === undefined) {
    const next: TrackNotificationsState = { enabled: false, permission: "unsupported" };
    state.set(next);
    return next;
  }
  let permission = readPermission();
  if (permission === "default") {
    try {
      const requested = await ctor.requestPermission();
      permission = requested === "granted" || requested === "denied" ? requested : "default";
    } catch {
      permission = readPermission();
    }
  }
  const enabled = permission === "granted";
  writeStoredEnabled(enabled);
  const next: TrackNotificationsState = { enabled, permission };
  state.set(next);
  return next;
};

export const disableTrackNotifications = (): TrackNotificationsState => {
  writeStoredEnabled(false);
  const next: TrackNotificationsState = { enabled: false, permission: readPermission() };
  state.set(next);
  return next;
};

export const trackNotificationBody = (track: CompactTrack): string => {
  const artists = track.artists.map((artist) => artist.name).join(" · ");
  const album = track.albumTitle ?? "";
  return [artists, album].filter((part) => part.length > 0).join(" — ");
};

export const notifyTrackChange = (track: CompactTrack): boolean => {
  const current = syncTrackNotifications();
  const ctor = notificationApi();
  if (ctor === undefined || !current.enabled || current.permission !== "granted") return false;
  try {
    const notification = new ctor(track.title, {
      body: trackNotificationBody(track),
      tag: NOTIFICATION_TAG,
      silent: true,
      ...(track.coverId === null ? {} : { icon: api.urls.cover("album", track.coverId) }),
    });
    notification.onclick = () => {
      if (typeof window !== "undefined") window.focus();
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
};

export const trackNotifications = {
  state: (): TrackNotificationsState => state.get(),
  changes: (): Stream.Stream<TrackNotificationsState> =>
    Stream.suspend(() => {
      syncTrackNotifications();
      return state.changes();
    }),
};

if (typeof window !== "undefined") {
  window.addEventListener("focus", syncTrackNotifications);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", syncTrackNotifications);
}
