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
  ["apps/server-effect/src/lib/safe-record.ts", "export type Rows = { [key: string]: string };\n"],
  [
    "apps/server-effect/src/lib/through-any.ts",
    "declare const value: string;\nexport const out = value as any;\n",
  ],
  [
    "apps/server-effect/src/lib/chained.ts",
    "declare const value: string;\nexport const out = value as object as string;\n",
  ],
  ["apps/server-effect/src/lib/erased.ts", 'export const out = JSON.parse("{}") as object;\n'],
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
  [
    "apps/server-effect/src/repositories/value-columns.ts",
    'export const numeric = (value: string | number) => typeof value === "number";\n',
  ],
  ["apps/web/src/lib/feature-probe.ts", 'export const server = typeof window === "undefined";\n'],
  [
    "apps/web/src/lib/predicate.ts",
    'import { Predicate } from "effect";\nexport const text = (value: string | number) => Predicate.isString(value);\n',
  ],
  [
    "apps/server-effect/src/lib/typeof.test.ts",
    'export const numeric = (value: string | number) => typeof value === "number";\n',
  ],
  [
    "packages/conformance/src/as-record.ts",
    "export const asRecord = (value: unknown): object => (value === null ? {} : {});\n",
  ],
  [
    "apps/server-effect/src/subsonic/error-channel.ts",
    'import type { Effect } from "effect";\nexport type Method = () => Effect.Effect<string, unknown>;\n',
  ],
  [
    "apps/server-effect/src/acquisition/decode.ts",
    'import { Schema } from "effect";\nexport const decodeAlbums = (payload: unknown) => Schema.decodeUnknownSync(Schema.String)(payload);\nexport const decodeWith = <S extends Schema.Decoder<unknown, never>>(schema: S, payload: unknown) =>\n  Schema.decodeUnknownSync(schema)(payload);\n',
  ],
  [
    "apps/server-effect/src/acquisition/forward.ts",
    "export const forward = (payload: unknown) => [payload];\n",
  ],
  [
    "apps/server-effect/src/http/problem.ts",
    "export const httpError = (status: number, code: string, detail: string) => ({ status, code, detail });\n",
  ],
  [
    "plugins/streamrip/src/client.ts",
    "export interface Client {\n  readonly search: (mediaType: string, query: string, limit: number) => void;\n}\n",
  ],
  [
    "apps/web/src/lib/callbacks.ts",
    "export const total = [1, 2].reduce((sum, value, index) => sum + value + index, 0);\nexport const pair = (left: number, right: number) => left + right;\nexport const single = (input: { readonly status: number; readonly code: string; readonly detail: string }) => input;\n",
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

  it("bans any dictionary types but leaves typed ones alone", () => {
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
  it("bans runtime typeof comparisons outside tests but allows existence probes", () => {
    expect(diagnosticsFor("apps/server-effect/src/repositories/value-columns.ts")).toEqual([
      error("no-runtime-typeof"),
    ]);
    expect(diagnosticsFor("apps/web/src/lib/feature-probe.ts")).toEqual([]);
    expect(diagnosticsFor("apps/web/src/lib/predicate.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/lib/typeof.test.ts")).toEqual([]);
  });

  it("bans unknown annotations except parameters decoded by Schema and Schema type arguments", () => {
    expect(diagnosticsFor("packages/conformance/src/as-record.ts")).toEqual([
      error("no-unknown-annotation"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/subsonic/error-channel.ts")).toEqual([
      error("no-unknown-annotation"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/acquisition/forward.ts")).toEqual([
      error("no-unknown-annotation"),
    ]);
    expect(diagnosticsFor("apps/server-effect/src/acquisition/decode.ts")).toEqual([]);
  });

  it("bans three or more positional parameters except callbacks handed to a call", () => {
    expect(diagnosticsFor("apps/server-effect/src/http/problem.ts")).toEqual([
      error("no-object-parameters"),
    ]);
    expect(diagnosticsFor("plugins/streamrip/src/client.ts")).toEqual([
      error("no-object-parameters"),
    ]);
    expect(diagnosticsFor("apps/web/src/lib/callbacks.ts")).toEqual([]);
  });
});
