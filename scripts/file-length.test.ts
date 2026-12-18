import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { fileLengthBaseline as baseline } from "./file-length-baseline.ts";

const MAX_LINES = 800;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = "scripts/file-length-baseline.ts";

const sources = (): ReadonlyArray<string> =>
  execFileSync("git", ["ls-files", "apps/*.ts", "plugins/*.ts"], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\n")
    .filter((file) => file.length > 0 && !file.endsWith(".test.ts"))
    .filter((file) => existsSync(join(repoRoot, file)));

const lineCount = (file: string): number =>
  readFileSync(join(repoRoot, file), "utf8").replace(/\n$/u, "").split("\n").length;

const lengths = new Map(sources().map((file) => [file, lineCount(file)]));

describe(`source files stay under ${MAX_LINES} lines`, () => {
  test("no file grows past the limit or its recorded baseline", () => {
    const offenders = [...lengths]
      .filter(([file, lines]) => lines > Math.max(MAX_LINES, baseline[file] ?? 0))
      .map(([file, lines]) => `${file}: ${lines} lines, split it`);
    expect(offenders).toEqual([]);
  });

  test("the baseline only records files that still exceed the limit, at their current length", () => {
    const stale = Object.entries(baseline)
      .filter(([file, recorded]) => {
        const lines = lengths.get(file);
        return lines === undefined || lines <= MAX_LINES || lines < recorded;
      })
      .map(
        ([file, recorded]) =>
          `${baselinePath}: ${file} records ${recorded}, now ${lengths.get(file) ?? "gone"}`,
      );
    expect(stale).toEqual([]);
  });
});
