import { describe, expect, test } from "vitest";
import {
  PRELOAD_CACHE_NAME,
  createPreloadCache,
  type PreloadCacheBucket,
  type PreloadCacheStorage,
} from "./preload.ts";

class MemoryCache implements PreloadCacheBucket {
  readonly entries = new Map<string, Response>();
  failNextPutWithQuota = false;

  async match(key: string): Promise<Response | undefined> {
    const hit = this.entries.get(key);
    return hit === undefined ? undefined : hit.clone();
  }

  async put(key: string, response: Response): Promise<void> {
    if (this.failNextPutWithQuota) {
      this.failNextPutWithQuota = false;
      const error = new Error("QuotaExceededError");
      error.name = "QuotaExceededError";
      throw error;
    }
    this.entries.set(key, response.clone());
  }

  async delete(key: string): Promise<boolean> {
    return this.entries.delete(key);
  }

  async keys(): Promise<ReadonlyArray<Request>> {
    return Array.from(this.entries.keys(), (url) => new Request(url));
  }
}

class MemoryCacheStorage implements PreloadCacheStorage {
  readonly buckets = new Map<string, MemoryCache>();

  async open(name: string): Promise<PreloadCacheBucket> {
    let bucket = this.buckets.get(name);
    if (bucket === undefined) {
      bucket = new MemoryCache();
      this.buckets.set(name, bucket);
    }
    return bucket;
  }

  async delete(name: string): Promise<boolean> {
    return this.buckets.delete(name);
  }
}

const audioResponse = (body: string): Response =>
  new Response(body, { status: 200, headers: { "content-type": "audio/mpeg" } });

describe("createPreloadCache", () => {
  test("fetches serially (concurrency 1), evicts oldest past window + 2, and resolves blob URLs", async () => {
    const storage = new MemoryCacheStorage();
    let inFlight = 0;
    let maxInFlight = 0;
    const fetched: Array<string> = [];

    const cache = createPreloadCache({
      caches: () => storage,
      fetch: async (input) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        fetched.push(input);
        await Promise.resolve();
        inFlight -= 1;
        return audioResponse(`bytes:${input}`);
      },
      isLocked: () => false,
      downloadUrl: (id) => `https://sonar.test/api/v1/download/${id}`,
      createObjectUrl: () => "blob:preloaded",
    });

    await cache.ensure([{ id: "t1" }, { id: "t2" }, { id: "t3" }]);
    expect(maxInFlight).toBe(1);
    expect(fetched).toHaveLength(3);
    expect(await cache.url("t2")).toBe("blob:preloaded");

    await cache.ensure([{ id: "t4" }, { id: "t5" }]);
    const bucket = storage.buckets.get(PRELOAD_CACHE_NAME);
    expect(bucket?.entries.size).toBe(4);
    expect(bucket?.entries.has("https://sonar.test/api/v1/download/t1")).toBe(false);
    expect(bucket?.entries.has("https://sonar.test/api/v1/download/t4")).toBe(true);
    expect(bucket?.entries.has("https://sonar.test/api/v1/download/t5")).toBe(true);
  });

  test("aborts in-flight fetch when a new ensure generation starts", async () => {
    const storage = new MemoryCacheStorage();
    let aborted = false;
    let releaseFirst: (() => void) | undefined;
    let markFirstStarted: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    const calls: Array<string> = [];

    const cache = createPreloadCache({
      caches: () => storage,
      fetch: (input, init) => {
        calls.push(input);
        if (input.endsWith("/t1")) {
          markFirstStarted?.();
          return new Promise<Response>((resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("aborted"));
            });
            releaseFirst = () => resolve(audioResponse("t1"));
          });
        }
        return Promise.resolve(audioResponse(input));
      },
      isLocked: () => false,
      downloadUrl: (id) => `https://sonar.test/api/v1/download/${id}`,
      createObjectUrl: () => "blob:preloaded",
    });

    const firstRun = cache.ensure([{ id: "t1" }, { id: "t2" }]);
    await firstStarted;
    const secondRun = cache.ensure([{ id: "t9" }]);
    await Promise.all([firstRun, secondRun]);

    expect(aborted).toBe(true);
    expect(calls).not.toContain("https://sonar.test/api/v1/download/t2");
    expect(calls).toContain("https://sonar.test/api/v1/download/t9");
    releaseFirst?.();
  });

  test("reduces silently on QuotaExceededError without throwing", async () => {
    const storage = new MemoryCacheStorage();
    const bucket = new MemoryCache();
    bucket.failNextPutWithQuota = true;
    storage.buckets.set(PRELOAD_CACHE_NAME, bucket);

    const cache = createPreloadCache({
      caches: () => storage,
      fetch: async () => audioResponse("audio"),
      isLocked: () => false,
      downloadUrl: (id) => `https://sonar.test/api/v1/download/${id}`,
      createObjectUrl: () => "blob:preloaded",
    });

    await expect(cache.ensure([{ id: "t1" }, { id: "t2" }])).resolves.toBeUndefined();
    expect(bucket.entries.size).toBe(0);
  });

  test("respects lock and clears sonar-preload-v1 on sign-out", async () => {
    const storage = new MemoryCacheStorage();
    let locked = false;

    const cache = createPreloadCache({
      caches: () => storage,
      fetch: async () => audioResponse("audio"),
      isLocked: () => locked,
      downloadUrl: (id) => `https://sonar.test/api/v1/download/${id}`,
      createObjectUrl: () => "blob:preloaded",
    });

    await cache.ensure([{ id: "t1" }]);
    expect(await cache.has("t1")).toBe(true);

    locked = true;
    expect(await cache.url("t1")).toBeNull();
    await cache.clear();
    expect(storage.buckets.has(PRELOAD_CACHE_NAME)).toBe(false);
  });

  test("no-ops cleanly when CacheStorage is unavailable", async () => {
    const cache = createPreloadCache({
      caches: () => undefined,
      fetch: async () => {
        throw new Error("should not fetch");
      },
      isLocked: () => false,
    });

    await expect(cache.ensure([{ id: "t1" }])).resolves.toBeUndefined();
    expect(await cache.url("t1")).toBeNull();
    await expect(cache.clear()).resolves.toBeUndefined();
  });
});
