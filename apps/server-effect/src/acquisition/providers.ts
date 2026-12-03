import type { AcquisitionProvider } from "@sonar/contract/domain";
import { Effect, FileSystem } from "effect";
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

const manifestCache = new Map<string, ReadonlyArray<ManifestEntry>>();

const loadManifest = (path: string) =>
  Effect.gen(function* () {
    const cached = manifestCache.get(path);
    if (cached !== undefined) return cached;
    const text = yield* Effect.tryPromise({
      try: () => readFile(path, "utf8"),
      catch: () => httpError(503, "provider_unavailable", "Local acquisition manifest is missing"),
    });
    const parsed = yield* Effect.try({
      try: () => JSON.parse(text) as unknown,
      catch: () => httpError(503, "provider_unavailable", "Local acquisition manifest is invalid"),
    });
    if (!Array.isArray(parsed)) {
      return yield* Effect.fail(
        httpError(503, "provider_unavailable", "Local manifest must be a list"),
      );
    }
    const entries = parsed.flatMap((item): ReadonlyArray<ManifestEntry> => {
      if (typeof item !== "object" || item === null) return [];
      const record = item as Record<string, unknown>;
      const stringValue = (key: string): string | undefined =>
        typeof record[key] === "string" ? record[key] : undefined;
      const title = stringValue("title");
      const artist = stringValue("artist");
      const album = stringValue("album");
      const file = stringValue("file");
      const providerId = stringValue("providerId");
      if (
        title === undefined ||
        artist === undefined ||
        album === undefined ||
        file === undefined ||
        providerId === undefined
      ) {
        return [];
      }
      const isrc = stringValue("isrc");
      const year = typeof record["year"] === "number" ? record["year"] : undefined;
      return [
        {
          providerId,
          title,
          artist,
          album,
          file,
          durationMs: typeof record["durationMs"] === "number" ? record["durationMs"] : 0,
          ...(isrc === undefined ? {} : { isrc }),
          ...(year === undefined ? {} : { year }),
        },
      ];
    });
    manifestCache.set(path, entries);
    return entries;
  });

export const discoverWithLocalProvider = (input: {
  readonly query: string;
  readonly limit: number;
  readonly manifestPath: string;
}) =>
  Effect.gen(function* () {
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
  });

export const fetchWithLocalProvider = (input: {
  readonly providerId: string;
  readonly manifestPath: string;
  readonly inboxDir: string;
}) =>
  Effect.gen(function* () {
    const entries = yield* loadManifest(input.manifestPath);
    const entry = entries.find((candidate) => candidate.providerId === input.providerId);
    if (entry === undefined) {
      return yield* Effect.fail(httpError(404, "provider_not_found", "Unknown provider item"));
    }
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(input.inboxDir, { recursive: true });
    const extension = entry.file.slice(entry.file.lastIndexOf("."));
    const target = join(input.inboxDir, `acquired-${uuidv7()}${extension}`);
    const copied = yield* Effect.result(fs.copyFile(entry.file, target));
    if (copied._tag === "Failure") {
      return yield* Effect.fail(
        httpError(500, "import_failed", `Cannot copy ${basename(entry.file)}`),
      );
    }
    return {
      path: target,
      title: entry.title,
      artist: entry.artist,
      album: entry.album,
      durationMs: entry.durationMs,
    } satisfies ProviderFile;
  });

export const unavailableProvider = (provider: ProviderName) =>
  httpError(503, "provider_unavailable", `${provider} is not configured`);
