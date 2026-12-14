import { Clock, Effect, Option, Predicate, Schema } from "effect";
import { createHash, createDecipheriv, createCipheriv, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { makeBlowfishCipher } from "./blowfish.ts";
import { asJsonObject } from "./json.ts";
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

export class DownloadError extends Schema.TaggedError<
  DownloadError,
  { readonly brand: unique symbol }
>()("DownloadError", {
  source: Schema.String,
  message: Schema.String,
}) {}

const decodeJsonText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const messageOf = <E>(error: E): string => (error instanceof Error ? error.message : String(error));

const attempt = <A>(source: Source, run: () => Promise<A>): Effect.Effect<A, DownloadError> =>
  Effect.tryPromise({
    try: run,
    catch: (error) => new DownloadError({ source, message: messageOf(error) }),
  });

const uniqueName = (prefix: string, suffix: string): Effect.Effect<string> =>
  Effect.map(Clock.currentTimeMillis, (millis) => `${prefix}-${millis}-${randomUUID()}${suffix}`);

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

export const createBasicDownloadable = (input: {
  readonly url: string;
  readonly extension: string;
  readonly source: Source;
}): Downloadable => {
  const url = input.url;
  const source = input.source;
  return {
    url,
    extension: input.extension,
    source,
    size: Effect.flatMap(HttpClient, (client) => client.head(url)),
    download: (path, onProgress) =>
      Effect.flatMap(HttpClient, (client) =>
        client.downloadToFile({ url, path, onProgress }).pipe(
          Effect.mapError((err) => new DownloadError({ source: source, message: err.message })),
          Effect.asVoid,
        ),
      ),
  };
};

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
            .downloadToFile({ url, path, onProgress })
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
          const info2 = decodeJsonText(buf.toString("utf-8"));
          if (Option.isNone(info2)) {
            return yield* Effect.fail(
              new DownloadError({ source: "deezer", message: "File not found" }),
            );
          }
          const errMsg = asJsonObject(info2.value)?.["error"];
          if (errMsg !== undefined) {
            return yield* Effect.fail(
              new DownloadError({
                source: "deezer",
                message: Predicate.isString(errMsg) ? errMsg : JSON.stringify(errMsg),
              }),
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
        const fs = yield* attempt("deezer", () => import("node:fs/promises"));
        yield* attempt("deezer", () => fs.writeFile(path, decrypted));
      }),
  };
};

const TIDAL_MASTER_KEY = Buffer.from("UIlTTEMmmLfGowo/UC60x2H45W6MdGgTRfo/umg4754=", "base64");

export const decryptMqaFile = (data: Buffer, encryptionKey: string): Buffer => {
  const securityToken = Buffer.from(encryptionKey, "base64");
  const iv = securityToken.subarray(0, 16);
  const encryptedSt = securityToken.subarray(16);
  const decryptor = createDecipheriv("aes-256-cbc", TIDAL_MASTER_KEY, iv);
  decryptor.setAutoPadding(false);
  const decryptedSt = Buffer.concat([decryptor.update(encryptedSt), decryptor.final()]);
  const key = decryptedSt.subarray(0, 16);
  const nonce = decryptedSt.subarray(16, 24);
  // PyCryptodome's AES.MODE_CTR(nonce=...) completes the counter block with an
  // 8-byte big-endian counter starting at 0, and Node takes the whole block as IV.
  const counterBlock = Buffer.concat([nonce, Buffer.alloc(8)]);
  const decipher = createCipheriv("aes-128-ctr", key, counterBlock);
  return Buffer.concat([decipher.update(data), decipher.final()]);
};

const isManifestUrl = (value: string): boolean => {
  const withoutFragment = value.split("#")[0] ?? value;
  const path = (withoutFragment.split("?")[0] ?? withoutFragment).toLowerCase();
  return path.endsWith(".m3u8") || path.endsWith(".m3u");
};

const MAX_MANIFEST_DEPTH = 3;

const PLAYABLE_CODECS: ReadonlyArray<string> = [
  "flac",
  "alac",
  "mp4a",
  "aac",
  "ec-3",
  "ac-3",
  "opus",
  "mp3",
];

interface HlsVariant {
  readonly uri: string;
  readonly bandwidth: number;
  readonly codecs: ReadonlyArray<string>;
}

interface HlsManifest {
  readonly variants: ReadonlyArray<HlsVariant>;
  readonly segments: ReadonlyArray<string>;
  readonly initSegment: string | undefined;
}

const splitAttributeList = (value: string): ReadonlyArray<string> => {
  const parts: Array<string> = [];
  let current = "";
  let quoted = false;
  for (const character of value) {
    if (character === '"') {
      quoted = !quoted;
      current += character;
    } else if (character === "," && !quoted) {
      parts.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  parts.push(current);
  return parts;
};

const parseAttributes = (value: string): Readonly<Record<string, string>> => {
  const attributes: Record<string, string> = {};
  for (const part of splitAttributeList(value)) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim().toUpperCase();
    const raw = part.slice(separator + 1).trim();
    attributes[name] = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  }
  return attributes;
};

const bandwidthOf = (attributes: Readonly<Record<string, string>>): number => {
  const raw = attributes["BANDWIDTH"];
  if (raw === undefined) return 0;
  const bandwidth = Number.parseInt(raw, 10);
  return Number.isNaN(bandwidth) ? 0 : bandwidth;
};

const codecsOf = (attributes: Readonly<Record<string, string>>): ReadonlyArray<string> => {
  const raw = attributes["CODECS"];
  if (raw === undefined) return [];
  return raw
    .split(",")
    .map((codec) => codec.trim().toLowerCase())
    .filter((codec) => codec.length > 0);
};

const parseManifest = (content: string): HlsManifest => {
  const lines = content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const variants: Array<HlsVariant> = [];
  const segments: Array<string> = [];
  let initSegment: string | undefined;
  let pending: Readonly<Record<string, string>> | undefined;
  for (const line of lines) {
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      pending = parseAttributes(line.slice("#EXT-X-STREAM-INF:".length));
    } else if (line.startsWith("#EXT-X-MAP:")) {
      const uri = parseAttributes(line.slice("#EXT-X-MAP:".length))["URI"];
      if (uri !== undefined) initSegment = uri;
    } else if (!line.startsWith("#")) {
      if (pending === undefined) {
        segments.push(line);
      } else {
        variants.push({ uri: line, bandwidth: bandwidthOf(pending), codecs: codecsOf(pending) });
        pending = undefined;
      }
    }
  }
  return { variants, segments, initSegment };
};

const isPlayableVariant = (variant: HlsVariant): boolean =>
  variant.codecs.every((codec) => PLAYABLE_CODECS.some((accepted) => codec.startsWith(accepted)));

const chooseVariant = (variants: ReadonlyArray<HlsVariant>): HlsVariant | undefined => {
  const first = variants[0];
  if (first === undefined) return undefined;
  const playable = variants.filter(isPlayableVariant);
  if (playable.length === 0) return first;
  return playable.reduce((best, candidate) =>
    candidate.bandwidth > best.bandwidth ? candidate : best,
  );
};

interface ManifestLookup {
  readonly client: HttpClientShape;
  readonly source: Source;
  readonly depth: number;
}

const resolveEntryUrl = (input: {
  readonly source: Source;
  readonly base: string | undefined;
  readonly entry: string;
}): Effect.Effect<string, DownloadError> => {
  const base = input.base;
  if (base === undefined) return Effect.succeed(input.entry);
  return Effect.try({
    try: () => new URL(input.entry, base).toString(),
    catch: (error) =>
      new DownloadError({
        source: input.source,
        message: `Cannot resolve ${input.entry} against ${base}: ${messageOf(error)}`,
      }),
  });
};

const manifestSegments = (
  input: ManifestLookup & { readonly base: string | undefined; readonly manifest: HlsManifest },
): Effect.Effect<ReadonlyArray<string>, DownloadError> =>
  Effect.gen(function* () {
    const variant = chooseVariant(input.manifest.variants);
    if (variant !== undefined) {
      const variantUrl = yield* resolveEntryUrl({
        source: input.source,
        base: input.base,
        entry: variant.uri,
      });
      return yield* fetchManifestSegments({
        client: input.client,
        source: input.source,
        depth: input.depth + 1,
        url: variantUrl,
      });
    }
    if (input.manifest.segments.length === 0) {
      return yield* Effect.fail(
        new DownloadError({
          source: input.source,
          message: `Manifest ${input.base ?? "inline"} has no segments`,
        }),
      );
    }
    const segments = yield* Effect.forEach(
      input.manifest.segments,
      (entry) => resolveEntryUrl({ source: input.source, base: input.base, entry }),
      { concurrency: 1 },
    );
    const initSegment = input.manifest.initSegment;
    if (initSegment === undefined) return segments;
    const initUrl = yield* resolveEntryUrl({
      source: input.source,
      base: input.base,
      entry: initSegment,
    });
    return [initUrl, ...segments];
  });

const fetchManifestSegments = (
  input: ManifestLookup & { readonly url: string },
): Effect.Effect<ReadonlyArray<string>, DownloadError> =>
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
    return yield* manifestSegments({
      client: input.client,
      source: input.source,
      depth: input.depth,
      base: input.url,
      manifest: parseManifest(manifest),
    });
  });

const tidalSegmentUrls = (
  client: HttpClientShape,
  entry: string,
): Effect.Effect<ReadonlyArray<string>, DownloadError> =>
  entry.trimStart().startsWith("#EXTM3U")
    ? manifestSegments({
        client,
        source: "tidal",
        depth: 0,
        base: undefined,
        manifest: parseManifest(entry),
      })
    : isManifestUrl(entry)
      ? fetchManifestSegments({ client, source: "tidal", depth: 0, url: entry })
      : Effect.succeed([entry]);

export const createTidalDownloadable = (input: {
  readonly m3u8OrUrl: string;
  readonly extension: string;
  readonly encryptionKey?: string | null;
  readonly trackId?: string;
}): Downloadable => {
  const m3u8OrUrl = input.m3u8OrUrl;
  const extension = input.extension;
  const encryptionKey = input.encryptionKey;
  const trackId = input.trackId;
  return {
    url: m3u8OrUrl,
    extension,
    source: "tidal",
    size: Effect.succeed(0),
    download: (path, onProgress) =>
      Effect.gen(function* () {
        const client = yield* HttpClient;
        const fs = yield* attempt("tidal", () => import("node:fs/promises"));
        const pathModule = yield* attempt("tidal", () => import("node:path"));
        const os = yield* attempt("tidal", () => import("node:os"));
        yield* attempt("tidal", () => fs.mkdir(pathModule.dirname(path), { recursive: true }));
        const segmentUrls = yield* tidalSegmentUrls(client, m3u8OrUrl);
        const workDir = yield* attempt("tidal", () =>
          fs.mkdtemp(pathModule.join(os.tmpdir(), "streamrip-tidal-")),
        );
        const partPath = `${path}.part`;
        yield* Effect.gen(function* () {
          const chunks: Buffer[] = [];
          let index = 0;
          for (const segmentUrl of segmentUrls) {
            const segmentPath = pathModule.join(workDir, `segment-${index}`);
            index++;
            yield* client.downloadToFile({ url: segmentUrl, path: segmentPath, onProgress }).pipe(
              Effect.mapError(
                (err) =>
                  new DownloadError({
                    source: "tidal",
                    message: `Segment ${segmentUrl}: ${err.message}`,
                  }),
              ),
            );
            chunks.push(yield* attempt("tidal", () => fs.readFile(segmentPath)));
          }
          const joined = Buffer.concat(chunks);
          const audio =
            encryptionKey !== null && encryptionKey !== undefined && trackId !== undefined
              ? yield* Effect.try({
                  try: () => decryptMqaFile(joined, encryptionKey),
                  catch: (err) => new DownloadError({ source: "tidal", message: messageOf(err) }),
                })
              : joined;
          yield* attempt("tidal", () => fs.writeFile(partPath, audio));
          yield* attempt("tidal", () => fs.rename(partPath, path));
        }).pipe(
          Effect.ensuring(
            attempt("tidal", () => fs.rm(workDir, { recursive: true, force: true })).pipe(
              Effect.ignore,
            ),
          ),
          Effect.ensuring(attempt("tidal", () => fs.unlink(partPath)).pipe(Effect.ignore)),
        );
      }),
  };
};

export const createQobuzDownloadable = (url: string, extension: string): Downloadable => ({
  url,
  extension,
  source: "qobuz",
  size: Effect.flatMap(HttpClient, (client) => client.head(url)),
  download: (path, onProgress) =>
    Effect.flatMap(HttpClient, (client) =>
      client.downloadToFile({ url, path, onProgress }).pipe(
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
    const fs = yield* attempt("soundcloud", () => import("node:fs/promises"));
    const os = yield* attempt("soundcloud", () => import("node:os"));
    const pathModule = yield* attempt("soundcloud", () => import("node:path"));
    const single = segmentPaths[0];
    if (segmentPaths.length === 1 && single !== undefined) {
      yield* attempt("soundcloud", () => fs.rename(single, outputPath));
      return;
    }
    const tmpdir = os.tmpdir();
    const listName = yield* uniqueName("streamrip-concat", ".txt");
    const concatListPath = pathModule.join(tmpdir, listName);
    const outName = yield* uniqueName("streamrip-out", ".mp3");
    const tempOut = pathModule.join(tmpdir, outName);
    const listContent = segmentPaths.map((p) => `file '${p.replaceAll("'", "'\\''")}'`).join("\n");
    yield* Effect.gen(function* () {
      yield* attempt("soundcloud", () => fs.writeFile(concatListPath, listContent, "utf-8"));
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
        catch: (err) => new DownloadError({ source: "soundcloud", message: messageOf(err) }),
      });
      yield* attempt("soundcloud", () => fs.rename(tempOut, outputPath));
    }).pipe(
      Effect.ensuring(attempt("soundcloud", () => fs.unlink(concatListPath)).pipe(Effect.ignore)),
      Effect.ensuring(attempt("soundcloud", () => fs.unlink(tempOut)).pipe(Effect.ignore)),
    );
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
      const fs = yield* attempt("soundcloud", () => import("node:fs/promises"));
      const pathModule = yield* attempt("soundcloud", () => import("node:path"));
      const os = yield* attempt("soundcloud", () => import("node:os"));
      yield* attempt("soundcloud", () => fs.mkdir(pathModule.dirname(path), { recursive: true }));
      const segmentUrls = yield* fetchManifestSegments({
        client,
        source: "soundcloud",
        depth: 0,
        url: m3u8Url,
      });
      const tmpdir = os.tmpdir();
      const runName = yield* uniqueName("sc-seg", "");
      const segmentPaths: Array<string> = [];
      for (let i = 0; i < segmentUrls.length; i++) {
        const segUrl = segmentUrls[i];
        if (segUrl === undefined) continue;
        const segPath = pathModule.join(tmpdir, `${runName}-${i}.ts`);
        yield* client
          .downloadToFile({ url: segUrl, path: segPath })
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
          attempt("soundcloud", () =>
            Promise.allSettled(segmentPaths.map((segmentPath) => fs.unlink(segmentPath))),
          ).pipe(Effect.ignore),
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
      const fs = yield* attempt("soundcloud", () => import("node:fs/promises"));
      const os = yield* attempt("soundcloud", () => import("node:os"));
      const pathModule = yield* attempt("soundcloud", () => import("node:path"));
      const tempName = yield* uniqueName("streamrip-original", ".audio");
      const temp = pathModule.join(os.tmpdir(), tempName);
      yield* attempt("soundcloud", () => fs.mkdir(pathModule.dirname(path), { recursive: true }));
      yield* client
        .downloadToFile({ url, path: temp, onProgress })
        .pipe(
          Effect.mapError(
            (err) => new DownloadError({ source: "soundcloud", message: err.message }),
          ),
        );
      yield* Effect.tryPromise({
        try: () => execFileAsync("ffmpeg", ["-i", temp, "-c:a", "flac", "-y", path]),
        catch: (err) => new DownloadError({ source: "soundcloud", message: messageOf(err) }),
      }).pipe(Effect.ensuring(attempt("soundcloud", () => fs.unlink(temp)).pipe(Effect.ignore)));
    }),
});
