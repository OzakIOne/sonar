import { Schema } from "effect";
import { api } from "./client.ts";
import { offlinePlaybackLocked } from "./offline-access.ts";

export const PRELOAD_CACHE_NAME = "sonar-preload-v1";
const EXTRA_BUDGET_ENTRIES = 2;

export interface PreloadTrackRef {
  readonly id: string;
}

export interface PreloadCacheBucket {
  readonly match: (key: string) => Promise<Response | undefined>;
  readonly put: (key: string, response: Response) => Promise<void>;
  readonly delete: (key: string) => Promise<boolean>;
  readonly keys: () => Promise<ReadonlyArray<Request>>;
}

export interface PreloadCacheStorage {
  readonly open: (name: string) => Promise<PreloadCacheBucket>;
  readonly delete: (name: string) => Promise<boolean>;
}

export interface PreloadCacheDeps {
  readonly caches: () => PreloadCacheStorage | undefined;
  readonly fetch: (input: string, init?: RequestInit) => Promise<Response>;
  readonly isLocked: () => boolean;
  readonly downloadUrl: (trackId: string) => string;
  readonly createObjectUrl: (blob: Blob) => string;
}

export interface PreloadCache {
  readonly ensure: (tracks: ReadonlyArray<PreloadTrackRef>) => Promise<void>;
  readonly url: (trackId: string) => Promise<string | null>;
  readonly has: (trackId: string) => Promise<boolean>;
  readonly clear: () => Promise<void>;
}

const defaultDeps = (): PreloadCacheDeps => ({
  caches: () => ("caches" in globalThis ? globalThis.caches : undefined),
  fetch: (input, init) => globalThis.fetch(input, init),
  isLocked: offlinePlaybackLocked,
  downloadUrl: (trackId) => api.urls.download(trackId),
  createObjectUrl: (blob) => URL.createObjectURL(blob),
});

const isQuotaError = (error: unknown): boolean =>
  Schema.is(Schema.instanceOf(Error))(error) &&
  (error.name === "QuotaExceededError" || error.message.includes("QuotaExceeded"));

export const createPreloadCache = (overrides?: Partial<PreloadCacheDeps>): PreloadCache => {
  const deps: PreloadCacheDeps = { ...defaultDeps(), ...overrides };
  let generation = 0;
  let activeAbort: AbortController | null = null;
  const insertionOrder: Array<string> = [];

  const openCache = async (): Promise<PreloadCacheBucket | null> => {
    const storage = deps.caches();
    if (storage === undefined) return null;
    try {
      return await storage.open(PRELOAD_CACHE_NAME);
    } catch {
      return null;
    }
  };

  const normalizeKey = (raw: string): string => {
    const base = globalThis.location?.href;
    if (base === undefined || base === "") return raw;
    try {
      return new URL(raw, base).href;
    } catch {
      return raw;
    }
  };

  const trackUrl = (trackId: string): string => normalizeKey(deps.downloadUrl(trackId));

  const recordKey = (key: string): void => {
    const existing = insertionOrder.indexOf(key);
    if (existing >= 0) insertionOrder.splice(existing, 1);
    insertionOrder.push(key);
  };

  const forgetKey = (key: string): void => {
    const existing = insertionOrder.indexOf(key);
    if (existing >= 0) insertionOrder.splice(existing, 1);
  };

  const syncKeysFromCache = async (cache: PreloadCacheBucket): Promise<ReadonlyArray<string>> => {
    try {
      const requests = await cache.keys();
      const present = new Set(requests.map((request) => request.url));
      for (let index = insertionOrder.length - 1; index >= 0; index -= 1) {
        const entry = insertionOrder[index];
        if (entry === undefined || !present.has(entry)) {
          insertionOrder.splice(index, 1);
        }
      }
      for (const request of requests) {
        if (!insertionOrder.includes(request.url)) {
          insertionOrder.push(request.url);
        }
      }
      return [...insertionOrder];
    } catch {
      return [...insertionOrder];
    }
  };

  const evictToBudget = async ({
    cache,
    protectedKeys,
    maxEntries,
  }: {
    readonly cache: PreloadCacheBucket;
    readonly protectedKeys: ReadonlySet<string>;
    readonly maxEntries: number;
  }): Promise<void> => {
    await syncKeysFromCache(cache);
    while (insertionOrder.length > maxEntries) {
      const victimIndex = insertionOrder.findIndex((key) => !protectedKeys.has(key));
      const targetIndex = victimIndex >= 0 ? victimIndex : 0;
      const victim = insertionOrder[targetIndex];
      if (victim === undefined) break;
      insertionOrder.splice(targetIndex, 1);
      await cache.delete(victim).catch(() => false);
    }
  };

  const abortInFlight = (): void => {
    if (activeAbort !== null) {
      activeAbort.abort();
      activeAbort = null;
    }
  };

  const ensure = async (tracks: ReadonlyArray<PreloadTrackRef>): Promise<void> => {
    generation += 1;
    const token = generation;
    abortInFlight();

    if (deps.isLocked() || tracks.length === 0) return;

    const cache = await openCache();
    if (cache === null || token !== generation || deps.isLocked()) return;

    const desiredKeys = new Set(tracks.map((track) => trackUrl(track.id)));
    const budget = tracks.length + EXTRA_BUDGET_ENTRIES;
    await evictToBudget({ cache, protectedKeys: desiredKeys, maxEntries: budget });
    if (token !== generation || deps.isLocked()) return;

    for (const track of tracks) {
      if (token !== generation || deps.isLocked()) return;
      const key = trackUrl(track.id);
      const existing = await cache.match(key).catch(() => undefined);
      if (existing !== undefined) {
        recordKey(key);
        continue;
      }

      const controller = new AbortController();
      activeAbort = controller;
      let response: Response;
      let buffer: ArrayBuffer;
      try {
        try {
          response = await deps.fetch(key, {
            credentials: "same-origin",
            signal: controller.signal,
          });
        } catch {
          if (token !== generation || controller.signal.aborted) return;
          continue;
        }
        if (token !== generation || deps.isLocked()) return;
        if (!response.ok) continue;

        try {
          buffer = await response.arrayBuffer();
        } catch {
          if (token !== generation || controller.signal.aborted) return;
          continue;
        }
      } finally {
        if (activeAbort === controller) activeAbort = null;
      }
      if (token !== generation || deps.isLocked() || buffer.byteLength === 0) continue;

      const contentType = response.headers.get("content-type") ?? "audio/mpeg";
      const stored = new Response(buffer, { headers: { "content-type": contentType } });
      try {
        await cache.put(key, stored);
        recordKey(key);
        await evictToBudget({ cache, protectedKeys: desiredKeys, maxEntries: budget });
      } catch (error) {
        if (isQuotaError(error)) {
          const oldest = insertionOrder.find((entry) => !desiredKeys.has(entry));
          if (oldest !== undefined) {
            forgetKey(oldest);
            await cache.delete(oldest).catch(() => false);
          }
          return;
        }
        return;
      }
    }
  };

  const url = async (trackId: string): Promise<string | null> => {
    if (deps.isLocked()) return null;
    const cache = await openCache();
    if (cache === null) return null;
    const key = trackUrl(trackId);
    const cached = await cache.match(key).catch(() => undefined);
    if (cached === undefined) return null;
    const blob = await cached.blob().catch(() => null);
    if (blob === null || deps.isLocked()) return null;
    return deps.createObjectUrl(blob);
  };

  const has = async (trackId: string): Promise<boolean> => {
    if (deps.isLocked()) return false;
    const cache = await openCache();
    if (cache === null) return false;
    const cached = await cache.match(trackUrl(trackId)).catch(() => undefined);
    return cached !== undefined;
  };

  const clear = async (): Promise<void> => {
    generation += 1;
    abortInFlight();
    insertionOrder.length = 0;
    const storage = deps.caches();
    if (storage === undefined) return;
    await storage.delete(PRELOAD_CACHE_NAME).catch(() => false);
  };

  return { ensure, url, has, clear };
};

export const preload = createPreloadCache();
