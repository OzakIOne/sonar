import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const instructionBudgets: Record<string, number> = {
  "AGENTS.md": 2800,
  "docs/spec/01-domain.md": 19000,
  "docs/glossary.md": 14500,
};

const bytesOf = (file: string): number => statSync(resolve(repoRoot, file)).size;

const textOf = (file: string): string => readFileSync(resolve(repoRoot, file), "utf8");

const referencedPaths = (source: string): ReadonlyArray<string> =>
  [...source.matchAll(/`([^`\n]+)`/g)]
    .map((match) => match[1] ?? "")
    .filter((candidate) => /^[a-z0-9._/-]+\.(md|yaml|sql|json|ts)$/u.test(candidate));

describe("agent instructions", () => {
  test("keep every instruction file inside its byte budget", () => {
    const over = Object.entries(instructionBudgets)
      .filter(([file, budget]) => bytesOf(file) > budget)
      .map(([file, budget]) => `${file}: ${bytesOf(file)} octets > ${budget}`);
    expect(
      over,
      "réduire la prose ou déplacer la règle dans un check ; un budget ne se relève pas sans supprimer autant",
    ).toEqual([]);
  });

  test("point every instruction file from the root file", () => {
    const root = textOf("AGENTS.md");
    const orphans = Object.keys(instructionBudgets).filter(
      (file) => file !== "AGENTS.md" && !root.includes(file),
    );
    expect(orphans).toEqual([]);
  });

  test("reference only files that exist", () => {
    const dead = referencedPaths(textOf("AGENTS.md")).filter(
      (candidate) => !existsSync(resolve(repoRoot, candidate)),
    );
    expect(dead).toEqual([]);
  });
});
