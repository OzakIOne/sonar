import { Effect, Schema } from "effect";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Codec } from "./types.ts";

const execFileAsync = promisify(execFile);

export class ConversionError extends Schema.TaggedError<
  ConversionError,
  { readonly brand: unique symbol }
>()("ConversionError", {
  message: Schema.String,
}) {}

interface CodecSpec {
  readonly codecLib: string;
  readonly container: string;
  readonly lossless: boolean;
  readonly extraArgs: ReadonlyArray<string>;
}

const CODECS: Record<Codec, CodecSpec> = {
  flac: {
    codecLib: "flac",
    container: "flac",
    lossless: true,
    extraArgs: ["-compression_level", "8"],
  },
  alac: { codecLib: "alac", container: "m4a", lossless: true, extraArgs: [] },
  opus: { codecLib: "libopus", container: "opus", lossless: false, extraArgs: ["-vbr", "on"] },
  mp3: { codecLib: "libmp3lame", container: "mp3", lossless: false, extraArgs: ["-q:a", "0"] },
  vorbis: { codecLib: "libvorbis", container: "ogg", lossless: false, extraArgs: ["-q:a", "6"] },
  aac: { codecLib: "aac", container: "m4a", lossless: false, extraArgs: [] },
};

const LOSSY_BITRATE: Partial<Record<Codec, number>> = { opus: 128, aac: 256 };

const SAMPLING_RATES: ReadonlyArray<number> = [44100, 48000, 88200, 96000, 176400, 192000];

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const attempt = <A>(label: string, run: () => Promise<A>): Effect.Effect<A, ConversionError> =>
  Effect.tryPromise({
    try: run,
    catch: (error) => new ConversionError({ message: `${label}: ${messageOf(error)}` }),
  });

const removeQuietly = (path: string, recursive: boolean): Effect.Effect<void> =>
  attempt(`failed to remove ${path}`, () => rm(path, { recursive, force: true })).pipe(
    Effect.asVoid,
    Effect.catch((error) => Effect.logDebug("converter.removal_failed", error.message)),
  );

const losslessFormat = (samplingRate?: number, bitDepth?: number): string | null => {
  const filters: string[] = [];
  if (typeof samplingRate === "number" && samplingRate > 0) {
    const rates = SAMPLING_RATES.filter((rate) => rate <= samplingRate);
    if (rates.length > 0) filters.push(`sample_rates=${rates.join("|")}`);
  }
  if (bitDepth === 16) filters.push("sample_fmts=s16p|s16");
  if (bitDepth === 24) filters.push("sample_fmts=s16p|s16|s32p|s32");
  return filters.length === 0 ? null : `aformat=${filters.join(":")}`;
};

export const buildConversionArgs = (input: {
  readonly filename: string;
  readonly outputPath: string;
  readonly codec: Codec;
  readonly samplingRate?: number;
  readonly bitDepth?: number;
}): ReadonlyArray<string> => {
  const spec = CODECS[input.codec];
  const args = ["-i", input.filename, "-vn", "-c:a", spec.codecLib, ...spec.extraArgs];
  if (spec.lossless) {
    const filter = losslessFormat(input.samplingRate, input.bitDepth);
    if (filter !== null) args.push("-af", filter);
  } else {
    const bitrate = LOSSY_BITRATE[input.codec];
    if (bitrate !== undefined) args.push("-b:a", `${bitrate}k`);
  }
  args.push("-y", input.outputPath);
  return args;
};

const placeConverted = (input: {
  readonly tempPath: string;
  readonly outputPath: string;
}): Effect.Effect<void, ConversionError> =>
  attempt(`failed to move ${input.tempPath} to ${input.outputPath}`, () =>
    rename(input.tempPath, input.outputPath),
  ).pipe(
    Effect.catch(() =>
      attempt(`failed to write ${input.outputPath}`, () =>
        copyFile(input.tempPath, input.outputPath),
      ).pipe(Effect.tap(() => removeQuietly(input.tempPath, false))),
    ),
  );

export const convertFile = (input: {
  readonly filename: string;
  readonly codec: Codec;
  readonly samplingRate?: number;
  readonly bitDepth?: number;
  readonly removeSource?: boolean;
}): Effect.Effect<string, ConversionError> =>
  Effect.gen(function* () {
    const spec = CODECS[input.codec];
    const tempDir = yield* attempt("failed to create the conversion temp dir", () =>
      mkdtemp(join(tmpdir(), "streamrip-")),
    );
    const outputPath = `${input.filename.replace(/\.[^.]+$/, "")}.${spec.container}`;
    const tempPath = join(tempDir, `output.${spec.container}`);

    return yield* Effect.gen(function* () {
      yield* attempt(`failed to convert ${input.filename}`, () =>
        execFileAsync(
          "ffmpeg",
          [
            ...buildConversionArgs({
              filename: input.filename,
              outputPath: tempPath,
              codec: input.codec,
              ...(input.samplingRate !== undefined ? { samplingRate: input.samplingRate } : {}),
              ...(input.bitDepth !== undefined ? { bitDepth: input.bitDepth } : {}),
            }),
          ],
          { maxBuffer: 16 * 1024 * 1024 },
        ),
      );

      const samePath = outputPath === input.filename;
      yield* placeConverted({ tempPath, outputPath });
      if (input.removeSource === true && !samePath) {
        yield* removeQuietly(input.filename, false);
      }
      return outputPath;
    }).pipe(Effect.ensuring(removeQuietly(tempDir, true)));
  });
