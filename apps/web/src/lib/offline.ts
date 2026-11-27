import type { Track } from "@sonar/api-client";
import { api } from "./client.ts";

const CACHE_NAME = "sonar-offline-v1";
const META_KEY = "sonar-offline-meta";

export interface OfflineEntry {
  readonly trackId: string;
  readonly title: string;
  readonly artist: string;
  readonly albumTitle: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly addedAt: string;
}

const readMeta = (): ReadonlyArray<OfflineEntry> => {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflineEntry[]) : [];
  } catch {
    return [];
  }
};

const writeMeta = (entries: ReadonlyArray<OfflineEntry>): void => {
  localStorage.setItem(META_KEY, JSON.stringify(entries));
};

const cacheKey = (trackId: string): string => `${api.urls.download(trackId)}`;

const cacheOf = async (): Promise<Cache> => caches.open(CACHE_NAME);

export const offline = {
  list: (): ReadonlyArray<OfflineEntry> => readMeta(),
  isDownloaded: (trackId: string): boolean => readMeta().some((entry) => entry.trackId === trackId),
  async download(track: Track): Promise<void> {
    const response = await fetch(cacheKey(track.id), { credentials: "same-origin" });
    if (!response.ok) throw new Error(`download ${response.status}`);
    const buffer = await response.arrayBuffer();
    const cache = await cacheOf();
    await cache.put(
      cacheKey(track.id),
      new Response(buffer, {
        headers: { "content-type": response.headers.get("content-type") ?? "audio/mpeg" },
      }),
    );
    writeMeta([
      ...readMeta().filter((entry) => entry.trackId !== track.id),
      {
        trackId: track.id,
        title: track.title,
        artist: track.artists.map((artist) => artist.name).join(" · "),
        albumTitle: track.albumTitle,
        durationMs: track.durationMs,
        sizeBytes: buffer.byteLength,
        addedAt: new Date().toISOString(),
      },
    ]);
  },
  async remove(trackId: string): Promise<void> {
    const cache = await cacheOf();
    await cache.delete(cacheKey(trackId));
    writeMeta(readMeta().filter((entry) => entry.trackId !== trackId));
  },
  async streamUrl(trackId: string): Promise<string | null> {
    if (!("caches" in globalThis)) return null;
    const cache = await cacheOf();
    const cached = await cache.match(cacheKey(trackId));
    if (cached === undefined) return null;
    return URL.createObjectURL(await cached.blob());
  },
  async estimate(): Promise<{ usage: number; quota: number }> {
    if (!("storage" in navigator) || navigator.storage.estimate === undefined) {
      return { usage: 0, quota: 0 };
    }
    const estimate = await navigator.storage.estimate();
    return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
  },
};
