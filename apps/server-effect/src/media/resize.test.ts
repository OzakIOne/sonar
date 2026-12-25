import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import { ensureResizedCover } from "./service.ts";

const run = (file: string, args: ReadonlyArray<string>): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

const makeImage = async (input: {
  readonly dir: string;
  readonly name: string;
  readonly source: string;
  readonly extra?: ReadonlyArray<string>;
}): Promise<string> => {
  const path = join(input.dir, input.name);
  await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    input.source,
    "-frames:v",
    "1",
    ...(input.extra ?? []),
    "-y",
    path,
  ]);
  return path;
};

const dimensionsOf = async (path: string): Promise<{ width: number; height: number }> => {
  const output = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0",
    path,
  ]);
  const [width, height] = output.trim().split(",").map(Number);
  return { width: width ?? 0, height: height ?? 0 };
};

const fixtures = [
  {
    name: "PNG with alpha and odd dimensions",
    filename: "alpha.png",
    source: "color=c=red@0.5:s=301x201,format=rgba",
  },
  {
    name: "odd JPEG",
    filename: "photo.jpg",
    source: "testsrc=s=301x201",
  },
  {
    name: "WebP with alpha",
    filename: "photo.webp",
    source: "color=c=blue@0.5:s=301x201,format=rgba",
  },
  {
    name: "thin PNG",
    filename: "thin.png",
    source: "color=c=green:s=1000x1",
  },
];

describe("cover resize", () => {
  test.each(fixtures)("resizes $name at requested sizes", async (fixture) => {
    const root = await mkdtemp(join(tmpdir(), `sonar-resize-${randomUUID()}-`));
    roots.push(root);
    const cacheDir = join(root, "cache");
    const sourcePath = await makeImage({
      dir: root,
      name: fixture.filename,
      source: fixture.source,
    });
    const sizes = [256, 512];
    const results = await Promise.all(
      sizes.map(async (size) => {
        const resized = await Effect.runPromise(
          Effect.provide(
            ensureResizedCover({
              sourcePath,
              sha256: `sha-${fixture.filename}-${size}`,
              size,
              cacheDir,
              ffmpegPath: "ffmpeg",
            }),
            NodeFileSystem.layer,
          ),
        );
        return { size, resized, dimensions: await dimensionsOf(resized.path) };
      }),
    );
    for (const result of results) {
      expect(result.resized.contentType).toBe("image/jpeg");
      expect(result.resized.size).toBeGreaterThan(0);
      expect(result.dimensions.width).toBeGreaterThan(0);
      expect(result.dimensions.height).toBeGreaterThan(0);
      expect(result.dimensions.width).toBeLessThanOrEqual(result.size);
      expect(result.dimensions.height).toBeLessThanOrEqual(result.size);
      expect(result.dimensions.width % 2).toBe(0);
      expect(result.dimensions.height % 2).toBe(0);
    }
  });
});
