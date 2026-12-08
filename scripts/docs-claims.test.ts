import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const claimBearingDocs = [
  "AGENTS.md",
  "README.md",
  "docs/runbook.md",
  "docs/verification.md",
  "docs/spec/01-domain.md",
  "docs/glossary.md",
] as const;

const commandsThatAreNotScripts = new Set([
  "add",
  "dlx",
  "exec",
  "install",
  "run",
  "update",
  "--filter",
]);

const tracked = (): ReadonlyArray<string> =>
  execFileSync("git", ["ls-files"], { cwd: repoRoot, encoding: "utf8" })
    .split("\n")
    .filter((file) => file.length > 0);

const read = (file: string): string => readFileSync(resolve(repoRoot, file), "utf8");

const sourceText = (): string =>
  tracked()
    .filter((file) => !file.endsWith(".md"))
    .map((file) => {
      try {
        return read(file);
      } catch {
        return "";
      }
    })
    .join("\n");

describe("docs claims", () => {
  test("only cites environment variables that the code reads", () => {
    const source = sourceText();
    const dead = claimBearingDocs.flatMap((doc) =>
      [...read(doc).matchAll(/\bSONAR_[A-Z0-9_]+\b/gu)]
        .map((match) => match[0])
        .filter((name) => !source.includes(name))
        .map((name) => `${doc}: ${name}`),
    );
    expect(dead).toEqual([]);
  });

  test("only cites pnpm scripts that package.json declares", () => {
    const scripts = Object.keys(
      (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts,
    );
    const dead = claimBearingDocs.flatMap((doc) =>
      [...read(doc).matchAll(/`pnpm (?:run )?([a-z][a-z0-9:-]*)`/gu)]
        .map((match) => match[1] ?? "")
        .filter((name) => !scripts.includes(name) && !commandsThatAreNotScripts.has(name))
        .map((name) => `${doc}: pnpm ${name}`),
    );
    expect(dead).toEqual([]);
  });
});
