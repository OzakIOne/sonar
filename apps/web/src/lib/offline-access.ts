import { readStoredString, removeStoredKey, writeStoredString } from "./kvs.ts";

const lockKey = "sonar-offline-lock";
let volatileOwner: string | null = null;

const lockOwner = (): string | null => readStoredString(lockKey) ?? volatileOwner;

export const offlinePlaybackLocked = (): boolean => lockOwner() !== null;

export const lockOfflinePlayback = (userId: string): void => {
  if (offlinePlaybackLocked()) return;
  volatileOwner = userId;
  if (writeStoredString(lockKey, userId)) volatileOwner = null;
};

export const unlockOfflinePlayback = (userId: string): void => {
  if (lockOwner() !== userId) return;
  volatileOwner = null;
  removeStoredKey(lockKey);
};

export const resetOfflineAccess = (): void => {
  volatileOwner = null;
};

export const onOfflinePlaybackLocked = (stop: () => void): void => {
  if (typeof window === "undefined") return;
  window.addEventListener("storage", (event) => {
    if (event.key === lockKey && event.newValue !== null) stop();
  });
};
