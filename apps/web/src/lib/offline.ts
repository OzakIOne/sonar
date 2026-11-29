import { Schema } from "effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { api } from "./client.ts";

const CACHE_NAME = "sonar-offline-v1";
const META_KEY = "sonar-offline-meta";

export const OfflineTrack = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  albumTitle: Schema.String,
  durationMs: Schema.Number,
  artists: Schema.Array(Schema.Struct({ name: Schema.String })),
});

const OfflineEntry = Schema.Struct({
  trackId: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  albumTitle: Schema.String,
  durationMs: Schema.Number,
  sizeBytes: Schema.Number,
  addedAt: Schema.String,
});

type OfflineEntry = typeof OfflineEntry.Type;

export interface OfflineUsage {
  readonly usage: number;
  readonly quota: number;
}

interface OfflineIndex {
  readonly entries: ReadonlyArray<OfflineEntry>;
  readonly usage: OfflineUsage;
}

const Entries = Schema.Array(OfflineEntry);
const emptyUsage: OfflineUsage = { usage: 0, quota: 0 };

const storage = (): Storage | undefined => globalThis.localStorage;

const readMeta = (): ReadonlyArray<OfflineEntry> => {
  try {
    const raw = storage()?.getItem(META_KEY) ?? null;
    if (raw === null) return [];
    return Schema.decodeUnknownSync(Entries)(JSON.parse(raw));
  } catch {
    return [];
  }
};

const writeMeta = (entries: ReadonlyArray<OfflineEntry>): void => {
  storage()?.setItem(META_KEY, JSON.stringify(entries));
};

const cacheKey = (trackId: string): string => `${api.urls.download(trackId)}`;

const cacheOf = async (): Promise<Cache> => caches.open(CACHE_NAME);

const estimate = async (): Promise<OfflineUsage> => {
  if (globalThis.navigator?.storage?.estimate === undefined) return emptyUsage;
  const estimate = await navigator.storage.estimate().catch(() => ({ usage: 0, quota: 0 }));
  return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
};

const indexAtom = Atom.make<OfflineIndex>({ entries: readMeta(), usage: emptyUsage }).pipe(
  Atom.keepAlive,
);
const entriesAtom = indexAtom.pipe(Atom.map((state) => state.entries));
const registry = AtomRegistry.make();
registry.mount(indexAtom);

const publish = async (): Promise<void> => {
  const usage = await estimate();
  registry.set(indexAtom, { entries: readMeta(), usage });
};

const entryOf = (track: typeof OfflineTrack.Type, sizeBytes: number): OfflineEntry => ({
  trackId: track.id,
  title: track.title,
  artist: track.artists.map((artist) => artist.name).join(" · "),
  albumTitle: track.albumTitle,
  durationMs: track.durationMs,
  sizeBytes,
  addedAt: new Date().toISOString(),
});

const snapshots = (): Stream.Stream<OfflineIndex> => AtomRegistry.toStream(registry, indexAtom);

export const offline = {
  list: (): ReadonlyArray<OfflineEntry> => registry.get(entriesAtom),
  isDownloaded: (trackId: string): boolean =>
    registry.get(entriesAtom).some((entry) => entry.trackId === trackId),
  entries: (): Stream.Stream<ReadonlyArray<OfflineEntry>> =>
    AtomRegistry.toStream(registry, entriesAtom),
  changes: (): Stream.Stream<OfflineIndex> => snapshots(),
  refresh: publish,
  async download(track: typeof OfflineTrack.Type): Promise<void> {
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
      entryOf(track, buffer.byteLength),
    ]);
    await publish();
  },
  async remove(trackId: string): Promise<void> {
    const cache = await cacheOf();
    await cache.delete(cacheKey(trackId));
    writeMeta(readMeta().filter((entry) => entry.trackId !== trackId));
    await publish();
  },
  async streamUrl(trackId: string): Promise<string | null> {
    if (!("caches" in globalThis)) return null;
    const cache = await cacheOf();
    const cached = await cache.match(cacheKey(trackId));
    if (cached === undefined) return null;
    return URL.createObjectURL(await cached.blob());
  },
};
