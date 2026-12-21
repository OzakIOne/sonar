import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string): string => readFileSync(join(repoRoot, file), "utf8");

const releaseAgeExclusions = (): ReadonlyArray<string> => {
  const block = /^minimumReleaseAgeExclude:\n((?: {2}- .+\n)*)/mu.exec(read("pnpm-workspace.yaml"));
  return [...(block?.[1] ?? "").matchAll(/^ {2}- "?([^"\n]+)"?$/gmu)].map(
    (match) => match[1] ?? "",
  );
};

describe("pnpm-workspace.yaml", () => {
  test("every minimumReleaseAgeExclude entry pins a version the lockfile still resolves", () => {
    const lockfile = read("pnpm-lock.yaml");
    const stale = releaseAgeExclusions()
      .filter(
        (entry) => !lockfile.includes(`\n  ${entry}:`) && !lockfile.includes(`\n  '${entry}':`),
      )
      .map((entry) => `pnpm-workspace.yaml: drop ${entry} from minimumReleaseAgeExclude`);
    expect(stale).toEqual([]);
  });
});
