import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const oxlintBin = resolve(repoRoot, "node_modules/.bin/oxlint");
const configPath = resolve(repoRoot, "tools/oxlint/effect-antislop.json");
const tempRoot = mkdtempSync(join(tmpdir(), "sonar-effect-antislop-"));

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
    diagnostic.code.startsWith("effect-antislop("),
  );
};

describe("effect-antislop oxlint rules", () => {
  it("enforces no-domain-effect-run on domain paths and allows outer boundaries and tests", () => {
    const snippet = `import { Effect } from "effect";\nexport const run = () => Effect.runPromise(Effect.succeed(1));\n`;

    for (const invalidPath of [
      "apps/server-effect/src/library/invalid-run.ts",
      "apps/server-effect/src/db/invalid-run.ts",
      "apps/server-effect/src/http/invalid-run.ts",
      "apps/web/src/app.ts",
      "apps/web/src/effect-pages/invalid-run.ts",
      "apps/web/src/lib/invalid-run.ts",
      "packages/api-client/src/invalid-run.ts",
    ]) {
      const diagnostics = lintSnippet(invalidPath, snippet);
      expect(diagnostics).toEqual([
        { code: "effect-antislop(no-domain-effect-run)", severity: "error" },
      ]);
    }

    for (const validPath of [
      "apps/server-effect/src/main.ts",
      "apps/server-effect/src/cli/valid-run.ts",
      "apps/server-effect/src/background/runtime.ts",
      "apps/web/src/main.ts",
      "apps/server-effect/src/library/valid-run.test.ts",
      "packages/api-client/src/generated.ts",
    ]) {
      expect(lintSnippet(validPath, snippet)).toEqual([]);
    }
  });

  it("enforces no-effect-context-reprovide across Effect implementations", () => {
    const invalid = `import { Effect } from "effect";\nexport const bad = Effect.context();\n`;
    const valid = `import { Effect } from "effect";\nexport const ok = Effect.succeed(1);\n`;

    expect(lintSnippet("apps/server-effect/src/library/reprovide.ts", invalid)).toEqual([
      { code: "effect-antislop(no-effect-context-reprovide)", severity: "error" },
    ]);
    expect(lintSnippet("apps/web/src/lib/reprovide.ts", invalid)).toEqual([
      { code: "effect-antislop(no-effect-context-reprovide)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/library/reprovide.test.ts", invalid)).toEqual([]);
    expect(lintSnippet("apps/server-effect/src/library/clean.ts", valid)).toEqual([]);
  });

  it("enforces no-catch-if-tagged-error on instanceof predicates", () => {
    const invalid = `import { Effect } from "effect";\nexport const bad = Effect.succeed(1).pipe(Effect.catchIf((error) => error instanceof Error, () => Effect.succeed(0)));\n`;
    const valid = `import { Effect } from "effect";\nexport const ok = Effect.succeed(1).pipe(Effect.catchIf((error: { retryable: boolean }) => error.retryable, () => Effect.succeed(0)));\n`;

    expect(lintSnippet("apps/web/src/effect-pages/catch-if.ts", invalid)).toEqual([
      { code: "effect-antislop(no-catch-if-tagged-error)", severity: "error" },
    ]);
    expect(lintSnippet("apps/web/src/effect-pages/catch-if-valid.ts", valid)).toEqual([]);
  });

  it("enforces no-service-flat-map-facade for sonar Context.Service names and suffixes", () => {
    const invalidCustom = `import { Effect } from "effect";\nexport const bad = Effect.flatMap(ServerConfig, (config) => Effect.succeed(config));\n`;
    const invalidWeb = `import { Effect } from "effect";\nexport const bad = Effect.flatMap(Toasts, (toasts) => toasts.show({ message: "hi" }));\n`;
    const invalidSuffix = `import { Effect } from "effect";\nexport const bad = Effect.flatMap(TrackRepository, (repo) => Effect.succeed(repo));\n`;
    const valid = `import { Effect } from "effect";\nexport const ok = Effect.succeed(1).pipe(Effect.flatMap((value) => Effect.succeed(value + 1)));\n`;

    expect(lintSnippet("apps/server-effect/src/auth/facade.ts", invalidCustom)).toEqual([
      { code: "effect-antislop(no-service-flat-map-facade)", severity: "error" },
    ]);
    expect(lintSnippet("apps/web/src/lib/facade.ts", invalidWeb)).toEqual([
      { code: "effect-antislop(no-service-flat-map-facade)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/library/facade.ts", invalidSuffix)).toEqual([
      { code: "effect-antislop(no-service-flat-map-facade)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/library/facade-valid.ts", valid)).toEqual([]);
  });

  it("enforces no-fallible-database-promise only in db and repository paths", () => {
    const invalid = `import { Effect } from "effect";\nexport const bad = Effect.promise(() => Promise.resolve(1));\n`;
    const valid = `import { Effect } from "effect";\nexport const ok = Effect.tryPromise({ try: () => Promise.resolve(1), catch: (cause) => cause });\n`;

    expect(lintSnippet("apps/server-effect/src/repositories/db-promise.ts", invalid)).toEqual([
      { code: "effect-antislop(no-fallible-database-promise)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/db/db-promise.ts", invalid)).toEqual([
      { code: "effect-antislop(no-fallible-database-promise)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/repositories/db-valid.ts", valid)).toEqual([]);
    expect(lintSnippet("apps/server-effect/src/background/valid-promise.ts", invalid)).toEqual([]);
  });

  it("enforces no-untyped-readable-stream-error across Effect streams", () => {
    const invalid = `import { Stream } from "effect";\nexport const bad = Stream.fromReadableStream({ evaluate: () => new ReadableStream(), onError: (error) => error });\n`;
    const valid = `import { Stream } from "effect";\nexport const ok = Stream.fromReadableStream({ evaluate: () => new ReadableStream(), onError: (cause) => ({ _tag: "StreamError", cause }) });\n`;

    expect(lintSnippet("apps/server-effect/src/media/stream-bad.ts", invalid)).toEqual([
      { code: "effect-antislop(no-untyped-readable-stream-error)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/media/stream-ok.ts", valid)).toEqual([]);
  });

  it("enforces no-sequential-effect-yield-in-loop on domain paths", () => {
    const invalid = [
      `import { Effect } from "effect";`,
      `export const bad = (items: ReadonlyArray<string>) => Effect.gen(function* () {`,
      `  const out: Array<string> = [];`,
      `  for (const item of items) {`,
      `    const value = yield* Effect.succeed(item);`,
      `    out.push(value);`,
      `  }`,
      `  return out;`,
      `});`,
    ].join("\n");
    const valid = `import { Effect } from "effect";\nexport const ok = (items: ReadonlyArray<string>) => Effect.forEach(items, (item) => Effect.succeed(item));\n`;

    expect(lintSnippet("apps/web/src/effect-pages/loop-bad.ts", invalid)).toEqual([
      { code: "effect-antislop(no-sequential-effect-yield-in-loop)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/library/loop-bad.ts", invalid)).toEqual([
      { code: "effect-antislop(no-sequential-effect-yield-in-loop)", severity: "error" },
    ]);
    expect(lintSnippet("apps/web/src/effect-pages/loop-ok.ts", valid)).toEqual([]);
  });

  it("enforces no-direct-process-env in server-effect outside server-config, cli, and tests", () => {
    const snippet = `export const value = process.env["SONAR_FFMPEG"] ?? "ffmpeg";\n`;

    expect(lintSnippet("apps/server-effect/src/media/env-bad.ts", snippet)).toEqual([
      { code: "effect-antislop(no-direct-process-env)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/auth/server-config.ts", snippet)).toEqual([]);
    expect(lintSnippet("apps/server-effect/src/cli/env-ok.ts", snippet)).toEqual([]);
    expect(lintSnippet("apps/server-effect/src/media/env-ok.test.ts", snippet)).toEqual([]);
  });

  it("enforces no-sql-in-http-routes outside tests", () => {
    const snippet = `import { SqlClient } from "effect/sql";\nexport const ref = SqlClient;\n`;

    expect(lintSnippet("apps/server-effect/src/http/sql-bad.ts", snippet)).toEqual([
      { code: "effect-antislop(no-sql-in-http-routes)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/http/sql-ok.test.ts", snippet)).toEqual([]);
    expect(lintSnippet("apps/server-effect/src/repositories/sql-ok.ts", snippet)).toEqual([]);
  });

  it("enforces no-throw-in-effect-gen while allowing throw inside nested Effect.try callbacks", () => {
    const invalidGen = [
      `import { Effect } from "effect";`,
      `export const bad = Effect.gen(function* () {`,
      `  yield* Effect.void;`,
      `  throw new Error("boom");`,
      `});`,
    ].join("\n");
    const invalidFn = [
      `import { Effect } from "effect";`,
      `export const badFn = Effect.fn("badFn")(function* () {`,
      `  yield* Effect.void;`,
      `  throw new Error("boom");`,
      `});`,
    ].join("\n");
    const validTry = [
      `import { Effect } from "effect";`,
      `export const ok = Effect.gen(function* () {`,
      `  return yield* Effect.try(() => {`,
      `    throw new Error("caught");`,
      `  });`,
      `});`,
    ].join("\n");

    expect(lintSnippet("apps/server-effect/src/library/throw-bad.ts", invalidGen)).toEqual([
      { code: "effect-antislop(no-throw-in-effect-gen)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/library/throw-fn-bad.ts", invalidFn)).toEqual([
      { code: "effect-antislop(no-throw-in-effect-gen)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/library/throw-ok.ts", validTry)).toEqual([]);
    expect(lintSnippet("apps/server-effect/src/library/throw-ok.test.ts", invalidGen)).toEqual([]);
  });

  it("enforces no-schema-class for Schema.Class and Schema.TaggedClass", () => {
    const invalidClass = `import { Schema } from "effect";\nexport class User extends Schema.Class<User>("User")({ id: Schema.String }) {}\n`;
    const invalidTagged = `import { Schema } from "effect";\nexport class Event extends Schema.TaggedClass<Event>()("Event", { id: Schema.String }) {}\n`;
    const valid = `import { Schema } from "effect";\nexport const User = Schema.Struct({ id: Schema.String });\n`;

    expect(lintSnippet("apps/server-effect/src/library/schema-class.ts", invalidClass)).toEqual([
      { code: "effect-antislop(no-schema-class)", severity: "error" },
    ]);
    expect(lintSnippet("apps/web/src/lib/schema-tagged.ts", invalidTagged)).toEqual([
      { code: "effect-antislop(no-schema-class)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/library/schema-ok.ts", valid)).toEqual([]);
  });

  it("enforces no-handrolled-error-class in server-effect", () => {
    const invalid = `export class CustomError extends Error {}\n`;
    const valid = `import { Schema } from "effect";\nexport class CustomError extends Schema.TaggedError<CustomError>()("CustomError", {}) {}\n`;

    expect(lintSnippet("apps/server-effect/src/library/err-bad.ts", invalid)).toEqual([
      { code: "effect-antislop(no-handrolled-error-class)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/library/err-ok.ts", valid)).toEqual([]);
    expect(lintSnippet("apps/server-effect/src/library/err-ok.test.ts", invalid)).toEqual([]);
  });

  it("enforces no-effect-sleep-in-tests and no-effect-sleep-in-web-pages", () => {
    const sleepSnippet = `import { Effect } from "effect";\nexport const wait = Effect.sleep("100 millis");\n`;

    expect(lintSnippet("apps/server-effect/src/library/sleep.test.ts", sleepSnippet)).toEqual([
      { code: "effect-antislop(no-effect-sleep-in-tests)", severity: "error" },
    ]);
    expect(lintSnippet("apps/web/src/effect-pages/poll.ts", sleepSnippet)).toEqual([
      { code: "effect-antislop(no-effect-sleep-in-web-pages)", severity: "error" },
    ]);
    expect(lintSnippet("apps/server-effect/src/acquisition/poll.ts", sleepSnippet)).toEqual([]);
  });

  it("requires every workspace src root to be in scope", () => {
    const roots = ["apps", "packages", "plugins"].flatMap((group) =>
      readdirSync(join(repoRoot, group), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(group, entry.name, "src"))
        .filter((root) => existsSync(join(repoRoot, root))),
    );
    const invalidGen = [
      `import { Effect } from "effect";`,
      `export const bad = Effect.gen(function* () {`,
      `  yield* Effect.void;`,
      `  throw new Error("boom");`,
      `});`,
    ].join("\n");

    expect(roots.length).toBeGreaterThan(0);
    for (const root of roots) {
      expect(lintSnippet(join(root, "coverage-probe.ts"), invalidGen), root).toEqual([
        { code: "effect-antislop(no-throw-in-effect-gen)", severity: "error" },
      ]);
    }
  });
});
