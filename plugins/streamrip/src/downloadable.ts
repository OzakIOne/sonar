import { Effect, Schema } from "effect";
import { createHash, createDecipheriv, createCipheriv } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { makeBlowfishCipher } from "./blowfish.ts";
import { HttpClient, type HttpClientShape } from "./http-client.ts";
import type { Source } from "./types.ts";

const execFileAsync = promisify(execFile);

export const parseM3u8Segments = (content: string): ReadonlyArray<string> => {
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const segments: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) continue;
    if (line.startsWith("#EXT-X-STREAM-INF")) {
      const next = lines[i + 1];
      if (next !== undefined && !next.startsWith("#")) {
        segments.push(next);
        i++;
      }
    } else if (!line.startsWith("#")) {
      segments.push(line);
    }
  }
  return segments;
};

export interface Downloadable {
  readonly url: string;
  readonly extension: string;
  readonly source: Source;
  readonly size: Effect.Effect<number, Error, HttpClient>;
  readonly download: (
    path: string,
    onProgress?: (bytes: number) => void,
  ) => Effect.Effect<void, DownloadError, HttpClient>;
}

export class DownloadError extends Schema.TaggedError<DownloadError>()("DownloadError", {
  source: Schema.String,
  message: Schema.String,
}) {}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value } : {};

const BLOWFISH_SECRET = "g4el58wc0zvf9na1";
const DEEZER_IV = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
const DEEZER_CHUNK_SIZE = 3 * 2048;
const DEEZER_ENCRYPTED_CHUNK_SIZE = 2048;

const hexDigitValue = (digit: string): number => {
  const code = digit.charCodeAt(0);
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  throw new Error(`Not a hexadecimal digit: ${digit}`);
};

export const generateBlowfishKey = (trackId: string): Buffer => {
  const md5Hash = createHash("md5").update(trackId, "utf-8").digest("hex");
  const key = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) {
    const high = hexDigitValue(md5Hash.charAt(i));
    const low = hexDigitValue(md5Hash.charAt(i + 16));
    const secret = BLOWFISH_SECRET.charCodeAt(i);
    key[i] = high ^ low ^ secret;
  }
  return key;
};

const decryptDeezerFile = (data: Buffer, trackId: string): Buffer => {
  const cipher = makeBlowfishCipher(generateBlowfishKey(trackId));
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < data.length; offset += DEEZER_CHUNK_SIZE) {
    const chunk = data.subarray(offset, Math.min(offset + DEEZER_CHUNK_SIZE, data.length));
    if (chunk.length >= DEEZER_ENCRYPTED_CHUNK_SIZE) {
      const decrypted = cipher.decryptCbc(
        DEEZER_IV,
        chunk.subarray(0, DEEZER_ENCRYPTED_CHUNK_SIZE),
      );
      chunks.push(decrypted, chunk.subarray(DEEZER_ENCRYPTED_CHUNK_SIZE));
    } else {
      chunks.push(chunk);
    }
  }
  return Buffer.concat(chunks);
};

export const createBasicDownloadable = (
  url: string,
  extension: string,
  source: Source,
): Downloadable => ({
  url,
  extension,
  source,
  size: Effect.flatMap(HttpClient, (client) => client.head(url)),
  download: (path, onProgress) =>
    Effect.flatMap(HttpClient, (client) =>
      client.downloadToFile(url, path, onProgress).pipe(
        Effect.mapError((err) => new DownloadError({ source: source, message: err.message })),
        Effect.asVoid,
      ),
    ),
});

export const createDeezerDownloadable = (
  url: string,
  info: { quality: number; qualityToSize: ReadonlyArray<number>; id: string },
): Downloadable => {
  const qualitiesAvailable = info.qualityToSize
    .map((size, i) => ({ size, i }))
    .filter((q) => q.size > 0);
  const maxQuality =
    qualitiesAvailable.length > 0 ? Math.max(...qualitiesAvailable.map((q) => q.i)) : 0;
  const quality = Math.min(info.quality, maxQuality);
  const extension = quality <= 1 ? "mp3" : "flac";
  const sizeValue = info.qualityToSize[quality] ?? 0;
  const isEncrypted = /\/m(?:obile|edia)\//.test(url);

  return {
    url,
    extension,
    source: "deezer",
    size: Effect.succeed(sizeValue),
    download: (path, onProgress) =>
      Effect.gen(function* () {
        const client = yield* HttpClient;
        if (!isEncrypted) {
          yield* client
            .downloadToFile(url, path, onProgress)
            .pipe(
              Effect.mapError(
                (err) => new DownloadError({ source: "deezer", message: err.message }),
              ),
            );
          return;
        }
        const resp = yield* client
          .get(url)
          .pipe(
            Effect.mapError((err) => new DownloadError({ source: "deezer", message: err.message })),
          );
        const buf = Buffer.from(
          yield* Effect.tryPromise({
            try: () => resp.arrayBuffer(),
            catch: (err) => new DownloadError({ source: "deezer", message: String(err) }),
          }),
        );
        if (buf.length < 20000 && !url.endsWith(".jpg")) {
          try {
            const info2 = asRecord(JSON.parse(buf.toString("utf-8")));
            const errMsg = info2["error"];
            if (errMsg !== undefined) {
              return yield* Effect.fail(
                new DownloadError({
                  source: "deezer",
                  message: typeof errMsg === "string" ? errMsg : JSON.stringify(errMsg),
                }),
              );
            }
          } catch {
            return yield* Effect.fail(
              new DownloadError({ source: "deezer", message: "File not found" }),
            );
          }
        }
        onProgress?.(buf.length);
        const decrypted = yield* Effect.try({
          try: () => decryptDeezerFile(buf, info.id),
          catch: (err) =>
            new DownloadError({
              source: "deezer",
              message: err instanceof Error ? err.message : String(err),
            }),
        });
        const fs = yield* Effect.promise(() => import("node:fs/promises"));
        yield* Effect.promise(() => fs.writeFile(path, decrypted));
      }),
  };
};

const TIDAL_MASTER_KEY = Buffer.from("UIlTTEMmmLfGowo/UC60x2H45W6MdGgTRfo/umg4754=", "base64");

const decryptMqaFile = (data: Buffer, encryptionKey: string): Buffer => {
  const securityToken = Buffer.from(encryptionKey, "base64");
  const iv = securityToken.subarray(0, 16);
  const encryptedSt = securityToken.subarray(16);
  const decryptor = createDecipheriv("aes-256-cbc", TIDAL_MASTER_KEY, iv);
  decryptor.setAutoPadding(false);
  const decryptedSt = Buffer.concat([decryptor.update(encryptedSt), decryptor.final()]);
  const key = decryptedSt.subarray(0, 16);
  const nonce = decryptedSt.subarray(16, 24);
  const decipher = createCipheriv("aes-128-ctr", key, nonce);
  return Buffer.concat([decipher.update(data), decipher.final()]);
};

const isManifestUrl = (value: string): boolean => {
  const withoutFragment = value.split("#")[0] ?? value;
  const path = (withoutFragment.split("?")[0] ?? withoutFragment).toLowerCase();
  return path.endsWith(".m3u8") || path.includes("/playlist/");
};

const MAX_MANIFEST_DEPTH = 3;

interface ManifestLookup {
  readonly client: HttpClientShape;
  readonly source: Source;
  readonly depth: number;
}

const fetchManifestSegments = (input: ManifestLookup & { readonly url: string }) =>
  Effect.gen(function* () {
    if (input.depth >= MAX_MANIFEST_DEPTH) {
      return yield* Effect.fail(
        new DownloadError({
          source: input.source,
          message: `Manifest nesting deeper than ${MAX_MANIFEST_DEPTH} at ${input.url}`,
        }),
      );
    }
    const manifest = yield* input.client.getText(input.url).pipe(
      Effect.mapError(
        (err) =>
          new DownloadError({
            source: input.source,
            message: `Manifest ${input.url}: ${err.message}`,
          }),
      ),
    );
    const entries = parseM3u8Segments(manifest);
    if (entries.length === 0) {
      return yield* Effect.fail(
        new DownloadError({
          source: input.source,
          message: `Manifest ${input.url} has no segments`,
        }),
      );
    }
    return yield* resolvePlaylistEntries({ ...input, entries, depth: input.depth + 1 });
  });

const resolveSegmentEntry = (
  input: ManifestLookup & { readonly entry: string },
): Effect.Effect<ReadonlyArray<string>, DownloadError> =>
  isManifestUrl(input.entry)
    ? fetchManifestSegments({ ...input, url: input.entry })
    : Effect.succeed([input.entry]);

const resolvePlaylistEntries = (
  input: ManifestLookup & { readonly entries: ReadonlyArray<string> },
): Effect.Effect<ReadonlyArray<string>, DownloadError> =>
  Effect.forEach(input.entries, (entry) => resolveSegmentEntry({ ...input, entry }), {
    concurrency: 1,
  }).pipe(Effect.map((resolved) => resolved.flat()));

const tidalSegmentUrls = (
  client: HttpClientShape,
  entry: string,
): Effect.Effect<ReadonlyArray<string>, DownloadError> =>
  entry.trimStart().startsWith("#EXTM3U")
    ? resolvePlaylistEntries({
        client,
        source: "tidal",
        depth: 0,
        entries: parseM3u8Segments(entry),
      }).pipe(
        Effect.filterOrFail(
          (segments) => segments.length > 0,
          () => new DownloadError({ source: "tidal", message: "Inline manifest has no segments" }),
        ),
      )
    : isManifestUrl(entry)
      ? fetchManifestSegments({ client, source: "tidal", depth: 0, url: entry })
      : Effect.succeed([entry]);

export const createTidalDownloadable = (
  m3u8OrUrl: string,
  extension: string,
  encryptionKey?: string | null,
  trackId?: string,
): Downloadable => ({
  url: m3u8OrUrl,
  extension,
  source: "tidal",
  size: Effect.succeed(0),
  download: (path, onProgress) =>
    Effect.gen(function* () {
      const client = yield* HttpClient;
      const fs = yield* Effect.promise(() => import("node:fs/promises"));
      const pathModule = yield* Effect.promise(() => import("node:path"));
      const os = yield* Effect.promise(() => import("node:os"));
      yield* Effect.promise(() => fs.mkdir(pathModule.dirname(path), { recursive: true }));
      const segmentUrls = yield* tidalSegmentUrls(client, m3u8OrUrl);
      const workDir = yield* Effect.promise(() =>
        fs.mkdtemp(pathModule.join(os.tmpdir(), "streamrip-tidal-")),
      );
      const partPath = `${path}.part`;
      yield* Effect.gen(function* () {
        const chunks: Buffer[] = [];
        let index = 0;
        for (const segmentUrl of segmentUrls) {
          const segmentPath = pathModule.join(workDir, `segment-${index}`);
          index++;
          yield* client.downloadToFile(segmentUrl, segmentPath, onProgress).pipe(
            Effect.mapError(
              (err) =>
                new DownloadError({
                  source: "tidal",
                  message: `Segment ${segmentUrl}: ${err.message}`,
                }),
            ),
          );
          chunks.push(yield* Effect.promise(() => fs.readFile(segmentPath)));
        }
        const joined = Buffer.concat(chunks);
        const audio =
          encryptionKey !== null && encryptionKey !== undefined && trackId !== undefined
            ? yield* Effect.try({
                try: () => Buffer.from(decryptMqaFile(joined, encryptionKey)),
                catch: (err) =>
                  new DownloadError({
                    source: "tidal",
                    message: err instanceof Error ? err.message : String(err),
                  }),
              })
            : joined;
        yield* Effect.promise(() => fs.writeFile(partPath, audio));
        yield* Effect.promise(() => fs.rename(partPath, path));
      }).pipe(
        Effect.ensuring(
          Effect.promise(() =>
            fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined),
          ),
        ),
        Effect.ensuring(Effect.promise(() => fs.unlink(partPath).catch(() => undefined))),
      );
    }),
});

export const createQobuzDownloadable = (url: string, extension: string): Downloadable => ({
  url,
  extension,
  source: "qobuz",
  size: Effect.flatMap(HttpClient, (client) => client.head(url)),
  download: (path, onProgress) =>
    Effect.flatMap(HttpClient, (client) =>
      client.downloadToFile(url, path, onProgress).pipe(
        Effect.mapError((err) => new DownloadError({ source: "qobuz", message: err.message })),
        Effect.asVoid,
      ),
    ),
});

const concatAudioFiles = (
  segmentPaths: ReadonlyArray<string>,
  outputPath: string,
): Effect.Effect<void, DownloadError> =>
  Effect.gen(function* () {
    const fs = yield* Effect.promise(() => import("node:fs/promises"));
    const os = yield* Effect.promise(() => import("node:os"));
    const pathModule = yield* Effect.promise(() => import("node:path"));
    if (segmentPaths.length === 1) {
      const single = segmentPaths[0];
      if (single !== undefined) {
        yield* Effect.promise(() => fs.rename(single, outputPath));
        return;
      }
    }
    const tmpdir = os.tmpdir();
    const concatListPath = pathModule.join(
      tmpdir,
      `streamrip-concat-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`,
    );
    const listContent = segmentPaths.map((p) => `file '${p.replaceAll("'", "'\\''")}'`).join("\n");
    yield* Effect.promise(() => fs.writeFile(concatListPath, listContent, "utf-8"));
    const tempOut = pathModule.join(
      tmpdir,
      `streamrip-out-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`,
    );
    try {
      yield* Effect.tryPromise({
        try: () =>
          execFileAsync("ffmpeg", [
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            concatListPath,
            "-c",
            "copy",
            "-y",
            tempOut,
          ]),
        catch: (err) =>
          new DownloadError({
            source: "soundcloud",
            message: err instanceof Error ? err.message : String(err),
          }),
      });
      yield* Effect.promise(() => fs.rename(tempOut, outputPath));
    } finally {
      yield* Effect.promise(() => fs.unlink(concatListPath).catch(() => undefined));
      yield* Effect.promise(() => fs.unlink(tempOut).catch(() => undefined));
    }
  });

export const createSoundcloudHlsDownloadable = (m3u8Url: string): Downloadable => ({
  url: m3u8Url,
  extension: "mp3",
  source: "soundcloud",
  size: Effect.gen(function* () {
    const client = yield* HttpClient;
    const content = yield* client
      .getText(m3u8Url)
      .pipe(
        Effect.mapError((err) => new DownloadError({ source: "soundcloud", message: err.message })),
      );
    const segments = parseM3u8Segments(content);
    return segments.length;
  }),
  download: (path, onProgress) =>
    Effect.gen(function* () {
      const client = yield* HttpClient;
      const fs = yield* Effect.promise(() => import("node:fs/promises"));
      const pathModule = yield* Effect.promise(() => import("node:path"));
      const os = yield* Effect.promise(() => import("node:os"));
      yield* Effect.promise(() => fs.mkdir(pathModule.dirname(path), { recursive: true }));
      const segmentUrls = yield* fetchManifestSegments({
        client,
        source: "soundcloud",
        depth: 0,
        url: m3u8Url,
      });
      const tmpdir = os.tmpdir();
      const segmentPaths: string[] = [];
      for (let i = 0; i < segmentUrls.length; i++) {
        const segUrl = segmentUrls[i];
        if (segUrl === undefined) continue;
        const segPath = pathModule.join(
          tmpdir,
          `sc-seg-${Date.now()}-${i}-${Math.random().toString(36).slice(2)}.ts`,
        );
        yield* client
          .downloadToFile(segUrl, segPath)
          .pipe(
            Effect.mapError(
              (err) => new DownloadError({ source: "soundcloud", message: err.message }),
            ),
          );
        segmentPaths.push(segPath);
        onProgress?.(1);
      }
      yield* concatAudioFiles(segmentPaths, path).pipe(
        Effect.ensuring(
          Effect.promise(() =>
            Promise.all(segmentPaths.map((p) => fs.unlink(p).catch(() => undefined))),
          ),
        ),
      );
    }),
});

export const createSoundcloudOriginalDownloadable = (url: string): Downloadable => ({
  url,
  extension: "flac",
  source: "soundcloud",
  size: Effect.flatMap(HttpClient, (client) => client.head(url)),
  download: (path, onProgress) =>
    Effect.gen(function* () {
      const client = yield* HttpClient;
      const fs = yield* Effect.promise(() => import("node:fs/promises"));
      const os = yield* Effect.promise(() => import("node:os"));
      const pathModule = yield* Effect.promise(() => import("node:path"));
      const temp = pathModule.join(
        os.tmpdir(),
        `streamrip-original-${Date.now()}-${Math.random().toString(36).slice(2)}.audio`,
      );
      yield* Effect.promise(() => fs.mkdir(pathModule.dirname(path), { recursive: true }));
      yield* client
        .downloadToFile(url, temp, onProgress)
        .pipe(
          Effect.mapError(
            (err) => new DownloadError({ source: "soundcloud", message: err.message }),
          ),
        );
      yield* Effect.tryPromise({
        try: () => execFileAsync("ffmpeg", ["-i", temp, "-c:a", "flac", "-y", path]),
        catch: (err) =>
          new DownloadError({
            source: "soundcloud",
            message: err instanceof Error ? err.message : String(err),
          }),
      }).pipe(Effect.ensuring(Effect.promise(() => fs.unlink(temp).catch(() => undefined))));
    }),
});
