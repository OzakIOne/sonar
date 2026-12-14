import { Option, Schema } from "effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { api } from "./client.ts";
import { CompactTrackSchema } from "./compact-track.ts";
import { offlinePlaybackLocked } from "./offline-access.ts";

const CACHE_NAME = "sonar-offline-v1";
const META_KEY = "sonar-offline-meta";

export class OfflineLockedError extends Schema.TaggedError<
  OfflineLockedError,
  { readonly brand: unique symbol }
>()("sonar/web/OfflineLockedError", {}) {}

export class OfflineDownloadError extends Schema.TaggedError<
  OfflineDownloadError,
  { readonly brand: unique symbol }
>()("sonar/web/OfflineDownloadError", {
  status: Schema.Number,
  detail: Schema.String,
}) {}

export type OfflineError = OfflineLockedError | OfflineDownloadError;

const OfflineErrorInstance = Schema.Union([
  Schema.instanceOf(OfflineLockedError),
  Schema.instanceOf(OfflineDownloadError),
]);

export const toOfflineError = (error: unknown): OfflineError => {
  if (Schema.is(OfflineErrorInstance)(error)) return error;
  return new OfflineDownloadError({
    status: 0,
    detail: error instanceof Error ? error.message : String(error),
  });
};

export const OfflineTrack = CompactTrackSchema;

export const OfflineEntry = Schema.Struct({
  trackId: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  albumTitle: Schema.String,
  durationMs: Schema.Number,
  sizeBytes: Schema.Number,
  addedAt: Schema.String,
  albumId: Schema.optional(CompactTrackSchema.fields.albumId),
  coverId: Schema.optional(CompactTrackSchema.fields.coverId),
  artists: Schema.optional(CompactTrackSchema.fields.artists),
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

const EntriesJson = Schema.fromJsonString(Schema.Array(OfflineEntry));
const decodeEntriesJson = Schema.decodeUnknownOption(EntriesJson);
const encodeEntriesJson = Schema.encodeSync(EntriesJson);
const emptyUsage: OfflineUsage = { usage: 0, quota: 0 };

const storage = (): Storage | undefined => globalThis.localStorage;

const readMeta = (): ReadonlyArray<OfflineEntry> => {
  try {
    const raw = storage()?.getItem(META_KEY) ?? null;
    if (raw === null) return [];
    return Option.getOrElse(decodeEntriesJson(raw), () => []);
  } catch {
    return [];
  }
};

const writeMeta = (entries: ReadonlyArray<OfflineEntry>): void => {
  storage()?.setItem(META_KEY, encodeEntriesJson(entries));
};

const cacheKey = (trackId: string): string => `${api.urls.download(trackId)}`;

const cacheOf = async (): Promise<Cache> => caches.open(CACHE_NAME);

const findCached = async (trackId: string): Promise<Response | undefined> => {
  if (!("caches" in globalThis)) return undefined;
  const cache = await cacheOf();
  return cache.match(cacheKey(trackId));
};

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
  const entries = readMeta();
  const { quota } = await estimate();
  const usage = entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  registry.set(indexAtom, { entries, usage: { usage, quota } });
};

const entryOf = (track: typeof OfflineTrack.Type, sizeBytes: number): OfflineEntry => ({
  trackId: track.id,
  title: track.title,
  artist: track.artists.map((artist) => artist.name).join(" · "),
  albumTitle: track.albumTitle,
  durationMs: track.durationMs,
  sizeBytes,
  addedAt: new Date().toISOString(),
  albumId: track.albumId,
  coverId: track.coverId,
  artists: track.artists,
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
    if (offlinePlaybackLocked()) throw new OfflineLockedError();
    const response = await fetch(cacheKey(track.id), { credentials: "same-origin" });
    if (!response.ok) {
      throw new OfflineDownloadError({
        status: response.status,
        detail: `download ${response.status}`,
      });
    }
    const buffer = await response.arrayBuffer();
    const cache = await cacheOf();
    if (offlinePlaybackLocked()) throw new OfflineLockedError();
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
    if (offlinePlaybackLocked()) throw new OfflineLockedError();
    await cache.delete(cacheKey(trackId));
    writeMeta(readMeta().filter((entry) => entry.trackId !== trackId));
    await publish();
  },
  async streamUrl(trackId: string): Promise<string | null> {
    if (offlinePlaybackLocked()) return null;
    const cached = await findCached(trackId);
    if (cached === undefined) return null;
    const blob = await cached.blob();
    return offlinePlaybackLocked() ? null : URL.createObjectURL(blob);
  },
};
