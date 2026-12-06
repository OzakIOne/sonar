import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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

const parseDiagnostics = (stdout: string): ReadonlyArray<LintDiagnostic> => {
  const parsed: unknown = JSON.parse(stdout);
  if (!isRecord(parsed) || !Array.isArray(parsed["diagnostics"])) return [];
  const results: Array<LintDiagnostic> = [];
  for (const entry of parsed["diagnostics"]) {
    if (!isRecord(entry)) continue;
    const code = entry["code"];
    const severity = entry["severity"];
    if (typeof code === "string" && typeof severity === "string") {
      results.push({ code, severity });
    }
  }
  return results;
};

const lintSnippet = (relativePath: string, source: string): ReadonlyArray<LintDiagnostic> => {
  const targetPath = join(tempRoot, relativePath);
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, source, "utf8");
  const result = spawnSync(oxlintBin, ["--config", configPath, "--format", "json", targetPath], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  return parseDiagnostics(result.stdout).filter((diagnostic) =>
    diagnostic.code.startsWith("anti-slop("),
  );
};

const error = (code: string): LintDiagnostic => ({
  code: "anti-slop(" + code + ")",
  severity: "error",
});

describe("anti-slop oxlint rules", () => {
  it("is loaded from the repository config", () => {
    expect(
      lintSnippet(
        "apps/server-effect/src/lib/dict.ts",
        "export type Rows = Record<string, any>;\n",
      ),
    ).toEqual([error("no-any-dictionary")]);
  });

  it("bans any dictionary types but leaves unknown ones alone", () => {
    const record = "export type Rows = Record<string, any>;\n";
    const indexSignature = "export type Rows = { [key: string]: any };\n";
    const safe = "export type Rows = { [key: string]: unknown };\n";

    expect(lintSnippet("apps/server-effect/src/lib/record.ts", record)).toEqual([
      error("no-any-dictionary"),
    ]);
    expect(lintSnippet("apps/server-effect/src/lib/index-signature.ts", indexSignature)).toEqual([
      error("no-any-dictionary"),
    ]);
    expect(lintSnippet("apps/server-effect/src/lib/safe-record.ts", safe)).toEqual([]);
  });

  it("bans casts through any or never and chained casts", () => {
    const throughAny = "declare const value: unknown;\nexport const out = value as any;\n";
    const chained =
      "declare const value: unknown;\nexport const out = value as unknown as string;\n";
    const erased = 'export const out = JSON.parse("{}") as unknown;\n';

    expect(lintSnippet("apps/server-effect/src/lib/through-any.ts", throughAny)).toEqual([
      error("no-double-assertion"),
    ]);
    expect(lintSnippet("apps/server-effect/src/lib/chained.ts", chained)).toEqual([
      error("no-double-assertion"),
    ]);
    expect(lintSnippet("apps/server-effect/src/lib/erased.ts", erased)).toEqual([]);
  });

  it("bans Reflect outside tests", () => {
    const snippet = "export const keys = Reflect.ownKeys({ a: 1 });\n";

    expect(lintSnippet("apps/server-effect/src/lib/reflect.ts", snippet)).toEqual([
      error("no-reflection"),
    ]);
    expect(lintSnippet("apps/server-effect/src/lib/reflect.test.ts", snippet)).toEqual([]);
  });

  it("bans module mocking but not plain spies", () => {
    const mocked = 'import { vi } from "vitest";\nvi.mock("./client.ts");\n';
    const spied = 'import { vi } from "vitest";\nexport const spy = vi.fn();\n';

    expect(lintSnippet("apps/web/src/lib/mocked.test.ts", mocked)).toEqual([
      error("no-module-mock"),
    ]);
    expect(lintSnippet("apps/web/src/lib/spied.ts", spied)).toEqual([]);
  });

  it("bans constructing Effect services outside layers and tests", () => {
    const invalid = "class TagRepository {}\nexport const repo = new TagRepository();\n";

    expect(lintSnippet("apps/server-effect/src/tags/repo.ts", invalid)).toEqual([
      error("no-service-constructor"),
    ]);
    expect(lintSnippet("apps/server-effect/src/tags/repo.test.ts", invalid)).toEqual([]);
    expect(lintSnippet("apps/server-effect/src/layers/tags.ts", invalid)).toEqual([]);
    expect(
      lintSnippet(
        "apps/server-effect/src/tags/error.ts",
        "class TagRepositoryError extends Error {}\nexport const failure = new TagRepositoryError();\n",
      ),
    ).toEqual([]);
  });
});
