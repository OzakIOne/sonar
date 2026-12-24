import type { AcquisitionProvider } from "@sonar/contract/domain";
import { Effect, FileSystem, Option, Schema } from "effect";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { httpError } from "../http/problem.ts";
import { uuidv7 } from "../ids.ts";

export type ProviderName = AcquisitionProvider;

export interface DiscoverResult {
  readonly provider: ProviderName;
  readonly providerId: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly durationMs: number;
  readonly isrc: string | null;
  readonly year: number | null;
  readonly coverUrl: string | null;
  readonly qualityHint: string | null;
}

export interface ProviderFile {
  readonly path: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly durationMs: number;
}

interface ManifestEntry {
  readonly providerId: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly durationMs: number;
  readonly file: string;
  readonly isrc?: string;
  readonly year?: number;
}

const ManifestEntrySchema = Schema.Struct({
  providerId: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  album: Schema.String,
  file: Schema.String,
  durationMs: Schema.optionalKey(Schema.Number),
  isrc: Schema.optionalKey(Schema.String),
  year: Schema.optionalKey(Schema.Number),
});
const decodeManifestArray = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);
const decodeManifestEntry = Schema.decodeUnknownOption(ManifestEntrySchema);

const manifestCache = new Map<string, ReadonlyArray<ManifestEntry>>();

export const loadLocalManifest = Effect.fn("Acquisition.loadLocalManifest")(function* (
  path: string,
) {
  const cached = manifestCache.get(path);
  if (cached !== undefined) return cached;
  const text = yield* Effect.tryPromise({
    try: () => readFile(path, "utf8"),
    catch: () =>
      httpError({
        status: 503,
        code: "provider_unavailable",
        detail: "Local acquisition manifest is missing",
      }),
  });
  const parsed = yield* decodeManifestArray(text).pipe(
    Effect.mapError(() =>
      httpError({
        status: 503,
        code: "provider_unavailable",
        detail: "Local acquisition manifest is invalid",
      }),
    ),
  );
  const entries = parsed.flatMap((item): ReadonlyArray<ManifestEntry> => {
    const decoded = decodeManifestEntry(item);
    if (Option.isNone(decoded)) return [];
    const entry = decoded.value;
    return [
      {
        providerId: entry.providerId,
        title: entry.title,
        artist: entry.artist,
        album: entry.album,
        file: entry.file,
        durationMs: Math.round(entry.durationMs ?? 0),
        ...(entry.isrc === undefined ? {} : { isrc: entry.isrc }),
        ...(entry.year === undefined ? {} : { year: Math.trunc(entry.year) }),
      },
    ];
  });
  manifestCache.set(path, entries);
  return entries;
});

const loadManifest = loadLocalManifest;

export const discoverWithLocalProvider = Effect.fn("Acquisition.discoverWithLocalProvider")(
  function* (input: {
    readonly query: string;
    readonly limit: number;
    readonly manifestPath: string;
  }) {
    const entries = yield* loadManifest(input.manifestPath);
    const needle = input.query.toLowerCase();
    return entries
      .filter((entry) =>
        `${entry.title} ${entry.artist} ${entry.album}`.toLowerCase().includes(needle),
      )
      .slice(0, input.limit)
      .map((entry): DiscoverResult => ({
        provider: "local",
        providerId: entry.providerId,
        title: entry.title,
        artist: entry.artist,
        album: entry.album,
        durationMs: entry.durationMs,
        isrc: entry.isrc ?? null,
        year: entry.year ?? null,
        coverUrl: null,
        qualityHint: "local",
      }));
  },
);

export const fetchWithLocalProvider = Effect.fn("Acquisition.fetchWithLocalProvider")(
  function* (input: {
    readonly providerId: string;
    readonly manifestPath: string;
    readonly inboxDir: string;
  }) {
    const entries = yield* loadManifest(input.manifestPath);
    const entry = entries.find((candidate) => candidate.providerId === input.providerId);
    if (entry === undefined) {
      return yield* Effect.fail(
        httpError({ status: 404, code: "provider_not_found", detail: "Unknown provider item" }),
      );
    }
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(input.inboxDir, { recursive: true });
    const extension = entry.file.slice(entry.file.lastIndexOf("."));
    const target = join(input.inboxDir, `acquired-${uuidv7()}${extension}`);
    const copied = yield* Effect.result(fs.copyFile(entry.file, target));
    if (copied._tag === "Failure") {
      return yield* Effect.fail(
        httpError({
          status: 500,
          code: "import_failed",
          detail: `Cannot copy ${basename(entry.file)}`,
        }),
      );
    }
    return {
      path: target,
      title: entry.title,
      artist: entry.artist,
      album: entry.album,
      durationMs: entry.durationMs,
    } satisfies ProviderFile;
  },
);

export const unavailableProvider = (provider: ProviderName) =>
  httpError({ status: 503, code: "provider_unavailable", detail: `${provider} is not configured` });
