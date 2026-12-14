import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "./client.ts";
import type { CompactTrack } from "./compact-track.ts";
import {
  advance,
  clearQueue,
  cycleRepeat,
  next,
  playQueue,
  player,
  restoreQueue,
  retry,
  snapshotQueue,
} from "./player.ts";
import {
  disableTrackNotifications,
  enableTrackNotifications,
  notifyTrackChange,
  syncTrackNotifications,
  trackNotificationBody,
  trackNotifications,
} from "./track-notifications.ts";

interface SentNotification {
  readonly title: string;
  readonly options: NotificationOptions | undefined;
  readonly close: ReturnType<typeof vi.fn>;
  onclick: (() => void) | null;
}

const sampleTrack = (id: string, title: string, coverId: string | null = null): CompactTrack => ({
  id,
  title,
  albumId: "album-1",
  albumTitle: "Nuit Blanche",
  coverId,
  artists: [
    { id: "artist-1", name: "QB9" },
    { id: "artist-2", name: "Kora" },
  ],
  durationMs: 180_000,
});

const installNotificationMock = (options: {
  permission: NotificationPermission;
  nextPermission?: NotificationPermission;
}) => {
  const sent: Array<SentNotification> = [];
  let permission = options.permission;
  const requestPermission = vi.fn(async () => {
    if (options.nextPermission !== undefined) permission = options.nextPermission;
    return permission;
  });
  class FakeNotification {
    static get permission(): NotificationPermission {
      return permission;
    }
    static requestPermission = requestPermission;
    readonly close = vi.fn();
    private readonly record: SentNotification;
    constructor(title: string, init?: NotificationOptions) {
      this.record = {
        title,
        options: init,
        close: this.close,
        onclick: null,
      };
      sent.push(this.record);
    }
    get onclick(): (() => void) | null {
      return this.record.onclick;
    }
    set onclick(handler: (() => void) | null) {
      this.record.onclick = handler;
    }
  }
  vi.stubGlobal("Notification", FakeNotification);
  return {
    sent,
    requestPermission,
    setPermission: (nextPermission: NotificationPermission) => {
      permission = nextPermission;
    },
  };
};

const installMemoryStorage = () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
  vi.stubGlobal("localStorage", storage);
  return map;
};

afterEach(() => {
  clearQueue();
  disableTrackNotifications();
  vi.unstubAllGlobals();
  syncTrackNotifications();
});

describe("trackNotifications", () => {
  test("formats notification body from artists and album", () => {
    expect(trackNotificationBody(sampleTrack("1", "Aube"))).toBe("QB9 · Kora — Nuit Blanche");
    expect(trackNotificationBody({ ...sampleTrack("1", "Aube"), albumTitle: "" })).toBe(
      "QB9 · Kora",
    );
    expect(trackNotificationBody({ ...sampleTrack("1", "Aube"), artists: [] })).toBe(
      "Nuit Blanche",
    );
  });

  test("reports unsupported when Notification API is missing", async () => {
    installMemoryStorage();
    vi.stubGlobal("Notification", undefined);
    expect(syncTrackNotifications()).toEqual({ enabled: false, permission: "unsupported" });
    expect(await enableTrackNotifications()).toEqual({ enabled: false, permission: "unsupported" });
    expect(notifyTrackChange(sampleTrack("1", "Aube"))).toBe(false);
  });

  test("requests permission only on enable and respects refusal", async () => {
    const store = installMemoryStorage();
    const mock = installNotificationMock({ permission: "default", nextPermission: "denied" });
    expect(syncTrackNotifications()).toEqual({ enabled: false, permission: "default" });
    expect(mock.requestPermission).not.toHaveBeenCalled();

    const afterRefusal = await enableTrackNotifications();
    expect(mock.requestPermission).toHaveBeenCalledTimes(1);
    expect(afterRefusal).toEqual({ enabled: false, permission: "denied" });
    expect(store.get("sonar.player.track-notifications")).toBeUndefined();
    expect(notifyTrackChange(sampleTrack("1", "Aube"))).toBe(false);
    expect(mock.sent).toHaveLength(0);
  });

  test("enables on granted permission, persists choice, and notifies on track change", async () => {
    const store = installMemoryStorage();
    const mock = installNotificationMock({ permission: "default", nextPermission: "granted" });
    const afterGrant = await enableTrackNotifications();
    expect(afterGrant).toEqual({ enabled: true, permission: "granted" });
    expect(store.get("sonar.player.track-notifications")).toBe("true");
    expect(trackNotifications.state()).toEqual({ enabled: true, permission: "granted" });

    playQueue({
      tracks: [sampleTrack("a", "Aube", "cov-1"), sampleTrack("b", "Brume", null)],
      start: 0,
    });
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0]?.title).toBe("Aube");
    expect(mock.sent[0]?.options).toMatchObject({
      body: "QB9 · Kora — Nuit Blanche",
      tag: "sonar-now-playing",
      silent: true,
      icon: api.urls.cover("album", "cov-1"),
    });

    next();
    expect(mock.sent).toHaveLength(2);
    expect(mock.sent[1]?.title).toBe("Brume");
    expect(mock.sent[1]?.options?.icon).toBeUndefined();

    disableTrackNotifications();
    expect(store.get("sonar.player.track-notifications")).toBeUndefined();
    playQueue({ tracks: [sampleTrack("c", "Crépuscule")], start: 0 });
    expect(mock.sent).toHaveLength(2);
  });

  test("stops notifying when browser permission is later revoked", async () => {
    installMemoryStorage();
    const mock = installNotificationMock({ permission: "granted" });
    await enableTrackNotifications();
    mock.setPermission("denied");
    expect(notifyTrackChange(sampleTrack("a", "Aube"))).toBe(false);
    expect(trackNotifications.state()).toEqual({ enabled: false, permission: "denied" });
    expect(mock.sent).toHaveLength(0);
  });

  test("focuses window and closes notification on click", async () => {
    installMemoryStorage();
    const focus = vi.fn();
    vi.stubGlobal("window", { focus });
    const mock = installNotificationMock({ permission: "granted" });
    await enableTrackNotifications();
    expect(notifyTrackChange(sampleTrack("a", "Aube"))).toBe(true);
    mock.sent[0]?.onclick?.();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(mock.sent[0]?.close).toHaveBeenCalledTimes(1);
  });

  test("does not notify on repeat-one, retry, or restoreQueue of the same track", async () => {
    installMemoryStorage();
    const mock = installNotificationMock({ permission: "granted" });
    await enableTrackNotifications();
    const a = sampleTrack("a", "Aube");
    playQueue({ tracks: [a], start: 0 });
    expect(mock.sent).toHaveLength(1);

    while (player.repeat() !== "one") cycleRepeat();
    advance();
    expect(mock.sent).toHaveLength(1);
    while (player.repeat() !== "off") cycleRepeat();

    retry();
    expect(mock.sent).toHaveLength(1);

    const saved = snapshotQueue();
    clearQueue();
    restoreQueue(saved);
    expect(mock.sent).toHaveLength(1);
  });

  test("handles dismissed permission prompt and unavailable localStorage without throwing", async () => {
    const previousLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Storage denied", "SecurityError");
      },
    });
    try {
      const mock = installNotificationMock({ permission: "default", nextPermission: "default" });
      expect(await enableTrackNotifications()).toEqual({ enabled: false, permission: "default" });
      expect(mock.requestPermission).toHaveBeenCalledTimes(1);
      expect(notifyTrackChange(sampleTrack("a", "Aube"))).toBe(false);
    } finally {
      if (previousLocalStorage !== undefined) {
        Object.defineProperty(globalThis, "localStorage", previousLocalStorage);
      } else {
        Reflect.deleteProperty(globalThis, "localStorage");
      }
    }
  });
});
