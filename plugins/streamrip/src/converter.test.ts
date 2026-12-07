import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { execFile } from "node:child_process";
import { access, chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildConversionArgs, convertFile } from "./converter.ts";

const execFileAsync = promisify(execFile);

const probe = async (path: string): Promise<Record<string, unknown>> => {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "a:0",
    "-show_entries",
    "stream=codec_name,sample_rate,channels,bits_per_raw_sample",
    "-of",
    "json",
    path,
  ]);
  const parsed: { streams?: ReadonlyArray<Record<string, unknown>> } = JSON.parse(stdout);
  return parsed.streams?.[0] ?? {};
};

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const makeFlac = async (path: string): Promise<void> => {
  await execFileAsync("ffmpeg", [
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.2",
    "-c:a",
    "flac",
    "-sample_fmt",
    "s32",
    "-ar",
    "96000",
    "-y",
    path,
  ]);
};

describe("buildConversionArgs", () => {
  it("constrains sample format and rate for ALAC", () => {
    const args = buildConversionArgs({
      filename: "in.flac",
      outputPath: "out.m4a",
      codec: "alac",
      samplingRate: 48000,
      bitDepth: 24,
    });
    expect(args).toContain("alac");
    const filter = args[args.indexOf("-af") + 1];
    expect(filter).toContain("sample_rates=44100|48000");
    expect(filter).toContain("sample_fmts=s16p|s16|s32p|s32");
  });

  it("uses a quality scale for mp3 and a bitrate for opus", () => {
    const mp3 = buildConversionArgs({ filename: "in.flac", outputPath: "out.mp3", codec: "mp3" });
    expect(mp3.join(" ")).toContain("-q:a 0");
    expect(mp3).not.toContain("-af");
    const opus = buildConversionArgs({
      filename: "in.flac",
      outputPath: "out.opus",
      codec: "opus",
    });
    expect(opus.join(" ")).toContain("-b:a 128k");
  });
});

describe("convertFile", () => {
  it("converts a 24 bit 96 kHz flac to 16 bit 48 kHz alac", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-convert-"));
    try {
      const source = join(directory, "track.flac");
      await makeFlac(source);
      const output = await Effect.runPromise(
        convertFile({
          filename: source,
          codec: "alac",
          samplingRate: 48000,
          bitDepth: 16,
          removeSource: true,
        }),
      );
      expect(output.endsWith(".m4a")).toBe(true);
      const stream = await probe(output);
      expect(stream["codec_name"]).toBe("alac");
      expect(Number(stream["sample_rate"])).toBe(48000);
      expect(await exists(source)).toBe(false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it("converts to mp3 and keeps the source when asked", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-convert-"));
    try {
      const source = join(directory, "track.flac");
      await makeFlac(source);
      const output = await Effect.runPromise(
        convertFile({ filename: source, codec: "mp3", removeSource: false }),
      );
      const stream = await probe(output);
      expect(stream["codec_name"]).toBe("mp3");
      expect(await exists(source)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it("rend une erreur ConversionError quand l'écriture du fichier converti échoue", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-convert-"));
    const readOnly = join(directory, "readonly");
    await mkdir(readOnly);
    const source = join(readOnly, "track.flac");
    await makeFlac(source);
    await chmod(readOnly, 0o500);
    try {
      const outcome = await Effect.runPromise(
        convertFile({ filename: source, codec: "mp3" }).pipe(
          Effect.as("converted"),
          Effect.catchTag("ConversionError", (error) => Effect.succeed(`failed: ${error.message}`)),
        ),
      );
      expect(outcome.startsWith("failed:")).toBe(true);
    } finally {
      await chmod(readOnly, 0o700);
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);
});
