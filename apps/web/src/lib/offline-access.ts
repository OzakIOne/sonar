const lockKey = "sonar-offline-lock";
let volatileOwner: string | null = null;

const lockOwner = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(lockKey) ?? volatileOwner;
  } catch {
    return volatileOwner;
  }
};

export const offlinePlaybackLocked = (): boolean => lockOwner() !== null;

export const lockOfflinePlayback = (userId: string): void => {
  if (offlinePlaybackLocked()) return;
  volatileOwner = userId;
  try {
    globalThis.localStorage?.setItem(lockKey, userId);
    if (globalThis.localStorage !== undefined) volatileOwner = null;
  } catch {
    return;
  }
};

export const unlockOfflinePlayback = (userId: string): void => {
  if (lockOwner() !== userId) return;
  volatileOwner = null;
  try {
    globalThis.localStorage?.removeItem(lockKey);
  } catch {
    return;
  }
};

export const onOfflinePlaybackLocked = (stop: () => void): void => {
  if (typeof window === "undefined") return;
  window.addEventListener("storage", (event) => {
    if (event.key === lockKey && event.newValue !== null) stop();
  });
};
