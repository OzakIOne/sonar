import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const oxlintBin = resolve(repoRoot, "node_modules/.bin/oxlint");
const configPath = resolve(repoRoot, ".oxlintrc.json");
const tempRoot = mkdtempSync(join(tmpdir(), "sonar-anti-slop-"));

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

interface LintDiagnostic {
  readonly code: string;
  readonly severity: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const normalizePath = (value: string): string => value.replaceAll("\\", "/");

const lintBatch = (
  files: ReadonlyArray<readonly [relativePath: string, source: string]>,
): ReadonlyMap<string, ReadonlyArray<LintDiagnostic>> => {
  const batchRoot = mkdtempSync(join(tempRoot, "batch-"));
  const targets: Array<string> = [];
  for (const [relativePath, source] of files) {
    const targetPath = join(batchRoot, relativePath);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, source, "utf8");
    targets.push(targetPath);
  }
  const result = spawnSync(oxlintBin, ["--config", configPath, "--format", "json", ...targets], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  const byFile = new Map<string, Array<LintDiagnostic>>();
  for (const [relativePath] of files) byFile.set(normalizePath(relativePath), []);
  const parsed: unknown = JSON.parse(result.stdout);
  if (!isRecord(parsed) || !Array.isArray(parsed["diagnostics"])) return byFile;
  for (const entry of parsed["diagnostics"]) {
    if (!isRecord(entry)) continue;
    const code = entry["code"];
    const severity = entry["severity"];
    const filename = entry["filename"];
    if (
      typeof code === "string" &&
      code.startsWith("anti-slop(") &&
      typeof severity === "string" &&
      typeof filename === "string"
    ) {
      const key = normalizePath(relative(batchRoot, resolve(repoRoot, filename)));
      const list = byFile.get(key);
      if (list !== undefined) list.push({ code, severity });
    }
  }
  return byFile;
};

const error = (code: string): LintDiagnostic => ({
  code: "anti-slop(" + code + ")",
  severity: "error",
});

const allResults = lintBatch([
  ["apps/server-effect/src/lib/dict.ts", "export type Rows = Record<string, any>;\n"],
  ["apps/server-effect/src/lib/record.ts", "export type Rows = Record<string, any>;\n"],
  ["apps/server-effect/src/lib/index-signature.ts", "export type Rows = { [key: string]: any };\n"],
  ["apps/server-effect/src/lib/safe-record.ts", "export type Rows = { [key: string]: unknown };\n"],
  [
    "apps/server-effect/src/lib/through-any.ts",
    "declare const value: unknown;\nexport const out = value as any;\n",
  ],
  [
    "apps/server-effect/src/lib/chained.ts",
    "declare const value: unknown;\nexport const out = value as unknown as string;\n",
  ],
  ["apps/server-effect/src/lib/erased.ts", 'export const out = JSON.parse("{}") as unknown;\n'],
  ["apps/server-effect/src/lib/reflect.ts", "export const keys = Reflect.ownKeys({ a: 1 });\n"],
  [
    "apps/server-effect/src/lib/reflect.test.ts",
    "export const keys = Reflect.ownKeys({ a: 1 });\n",
  ],
  ["apps/web/src/lib/mocked.test.ts", 'import { vi } from "vitest";\nvi.mock("./client.ts");\n'],
  ["apps/web/src/lib/spied.ts", 'import { vi } from "vitest";\nexport const spy = vi.fn();\n'],
  [
    "apps/server-effect/src/tags/repo.ts",
    "class TagRepository {}\nexport const repo = new TagRepository();\n",
  ],
  [
    "apps/server-effect/src/tags/repo.test.ts",
    "class TagRepository {}\nexport const repo = new TagRepository();\n",
  ],
  [
    "apps/server-effect/src/layers/tags.ts",
    "class TagRepository {}\nexport const repo = new TagRepository();\n",
  ],
  [
    "apps/server-effect/src/tags/error.ts",
    "class TagRepositoryError extends Error {}\nexport const failure = new TagRepositoryError();\n",
  ],
]);

const diagnosticsFor = (relativePath: string): ReadonlyArray<LintDiagnostic> =>
  allResults.get(normalizePath(relativePath)) ?? [];

describe("anti-slop oxlint rules", () => {
  it("is loaded from the repository config", () => {
    expect(diagnosticsFor("apps/server-effect/src/lib/dict.ts")).toEqual([
      error("no-any-dictionary"),
    ]);
  });

  it("bans any dictionary types but leaves unknown ones alone", () => {
    expect(diagnosticsFor("apps/server-effect/src/lib/record.ts")).toEqual([
      error("no-any-dictionary"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/lib/index-signature.ts")).toEqual([
      error("no-any-dictionary"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/lib/safe-record.ts")).toEqual([]);
  });

  it("bans casts through any or never and chained casts", () => {
    expect(diagnosticsFor("apps/server-effect/src/lib/through-any.ts")).toEqual([
      error("no-double-assertion"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/lib/chained.ts")).toEqual([
      error("no-double-assertion"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/lib/erased.ts")).toEqual([]);
  });

  it("bans Reflect outside tests", () => {
    expect(diagnosticsFor("apps/server-effect/src/lib/reflect.ts")).toEqual([
      error("no-reflection"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/lib/reflect.test.ts")).toEqual([]);
  });

  it("bans module mocking but not plain spies", () => {
    expect(diagnosticsFor("apps/web/src/lib/mocked.test.ts")).toEqual([error("no-module-mock")]);
    expect(diagnosticsFor("apps/web/src/lib/spied.ts")).toEqual([]);
  });

  it("bans constructing Effect services outside layers and tests", () => {
    expect(diagnosticsFor("apps/server-effect/src/tags/repo.ts")).toEqual([
      error("no-service-constructor"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/tags/repo.test.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/layers/tags.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/tags/error.ts")).toEqual([]);
  });
});
