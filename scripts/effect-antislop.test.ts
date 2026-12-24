import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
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
      code.startsWith("effect-antislop(") &&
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

const runSnippet = `import { Effect } from "effect";\nexport const run = () => Effect.runPromise(Effect.succeed(1));\n`;
const invalidReprovide = `import { Effect } from "effect";\nexport const bad = Effect.context();\n`;
const validReprovide = `import { Effect } from "effect";\nexport const ok = Effect.succeed(1);\n`;
const invalidCatchIf = `import { Effect } from "effect";\nexport const bad = Effect.succeed(1).pipe(Effect.catchIf((error) => error instanceof Error, () => Effect.succeed(0)));\n`;
const validCatchIf = `import { Effect } from "effect";\nexport const ok = Effect.succeed(1).pipe(Effect.catchIf((error: { retryable: boolean }) => error.retryable, () => Effect.succeed(0)));\n`;
const invalidFacadeCustom = `import { Effect } from "effect";\nexport const bad = Effect.flatMap(ServerConfig, (config) => Effect.succeed(config));\n`;
const invalidFacadeWeb = `import { Effect } from "effect";\nexport const bad = Effect.flatMap(Toasts, (toasts) => toasts.show({ message: "hi" }));\n`;
const invalidFacadeSuffix = `import { Effect } from "effect";\nexport const bad = Effect.flatMap(TrackRepository, (repo) => Effect.succeed(repo));\n`;
const validFacade = `import { Effect } from "effect";\nexport const ok = Effect.succeed(1).pipe(Effect.flatMap((value) => Effect.succeed(value + 1)));\n`;
const invalidDbPromise = `import { Effect } from "effect";\nexport const bad = Effect.promise(() => Promise.resolve(1));\n`;
const validDbPromise = `import { Effect } from "effect";\nexport const ok = Effect.tryPromise({ try: () => Promise.resolve(1), catch: (cause) => cause });\n`;
const invalidStream = `import { Stream } from "effect";\nexport const bad = Stream.fromReadableStream({ evaluate: () => new ReadableStream(), onError: (error) => error });\n`;
const validStream = `import { Stream } from "effect";\nexport const ok = Stream.fromReadableStream({ evaluate: () => new ReadableStream(), onError: (cause) => ({ _tag: "StreamError", cause }) });\n`;
const invalidLoop = [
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
const validLoop = `import { Effect } from "effect";\nexport const ok = (items: ReadonlyArray<string>) => Effect.forEach(items, (item) => Effect.succeed(item));\n`;
const envSnippet = `export const value = process.env["SONAR_FFMPEG"] ?? "ffmpeg";\n`;
const sqlSnippet = `import { SqlClient } from "effect/sql";\nexport const ref = SqlClient;\n`;
const invalidThrowGen = [
  `import { Effect } from "effect";`,
  `export const bad = Effect.gen(function* () {`,
  `  yield* Effect.void;`,
  `  throw new Error("boom");`,
  `});`,
].join("\n");
const invalidThrowFn = [
  `import { Effect } from "effect";`,
  `export const badFn = Effect.fn("badFn")(function* () {`,
  `  yield* Effect.void;`,
  `  throw new Error("boom");`,
  `});`,
].join("\n");
const validThrowTry = [
  `import { Effect } from "effect";`,
  `export const ok = Effect.gen(function* () {`,
  `  return yield* Effect.try(() => {`,
  `    throw new Error("caught");`,
  `  });`,
  `});`,
].join("\n");
const invalidSchemaClass = `import { Schema } from "effect";\nexport class User extends Schema.Class<User>("User")({ id: Schema.String }) {}\n`;
const invalidSchemaTagged = `import { Schema } from "effect";\nexport class Event extends Schema.TaggedClass<Event>()("Event", { id: Schema.String }) {}\n`;
const validSchema = `import { Schema } from "effect";\nexport const User = Schema.Struct({ id: Schema.String });\n`;
const invalidErr = `export class CustomError extends Error {}\n`;
const validErr = `import { Schema } from "effect";\nexport class CustomError extends Schema.TaggedError<CustomError>()("CustomError", {}) {}\n`;
const sleepSnippet = `import { Effect } from "effect";\nexport const wait = Effect.sleep("100 millis");\n`;

const databaseImport = `import { databaseLayer } from "../db/database.ts";\nexport const layer = databaseLayer;\n`;
const driverImport = `import { DatabaseSync } from "node:sqlite";\nexport const open = (file: string) => new DatabaseSync(file);\n`;
const driverTypeImport = `import type { DatabaseSync } from "node:sqlite";\nexport type Database = DatabaseSync;\n`;
const transactionSnippet = (body: string) =>
  [
    `import { Deferred, Effect, FileSystem } from "effect";`,
    `import { HttpClient, SqlClient } from "effect/sql";`,
    body,
  ].join("\n");
const slowTransactions = {
  "tx-direct": `export const bad = (sql) => sql.withTransaction(Effect.promise(() => work()));`,
  "tx-fetch": `export const bad = (sql) => sql.withTransaction(Effect.gen(function* () { yield* call(() => fetch("https://peer")); }));`,
  "tx-helper": `const pause = () => Effect.sleep("1 second");\nexport const bad = (sql) => sql.withTransaction(Effect.gen(function* () { yield* pause(); }));`,
  "tx-named-helper": `const load = Effect.fn("load")(function* () { yield* Effect.tryPromise(() => work()); });\nexport const bad = (sql) => sql.withTransaction(load());`,
  "tx-pipe": `export const bad = (sql, gate) => Deferred.await(gate).pipe(sql.withTransaction);`,
  "tx-client": `export const bad = Effect.gen(function* () { const sql = yield* SqlClient.SqlClient; const client = yield* HttpClient.HttpClient; yield* sql.withTransaction(client.get("https://peer")); });`,
  "tx-files": `export const bad = (sql) => sql.withTransaction(Effect.gen(function* () { const fs = yield* FileSystem.FileSystem; yield* fs.remove("a"); }));`,
};
const quickTransactions = {
  "tx-sql": `const save = (sql, id) => sql\`DELETE FROM jobs WHERE id = \${id}\`;\nexport const ok = (sql) => sql.withTransaction(Effect.gen(function* () { yield* save(sql, "a"); }));`,
  "tx-before": `export const ok = (sql) => Effect.gen(function* () { const rows = yield* Effect.promise(() => work()); const kept = rows.filter(Boolean); yield* sql.withTransaction(save(sql, kept)); });`,
};
const blockingCalls = {
  "sync-named": `import { existsSync } from "node:fs";\nexport const bad = (path: string) => existsSync(path);\n`,
  "sync-renamed": `import { readFileSync as read } from "node:fs";\nexport const bad = (path: string) => read(path);\n`,
  "sync-namespace": `import * as fs from "node:fs";\nexport const bad = (path: string) => fs.statSync(path);\n`,
  "sync-process": `import { spawnSync } from "node:child_process";\nexport const bad = () => spawnSync("ffmpeg");\n`,
};
const harmlessCalls = {
  "sync-startup": `import { mkdirSync } from "node:fs";\nmkdirSync("data", { recursive: true });\n`,
  "sync-schema": `import { Schema } from "effect";\nexport const ok = (value: string) => Schema.decodeSync(Schema.String)(value);\n`,
  "sync-key": `import { hkdfSync } from "node:crypto";\nexport const ok = () => hkdfSync("sha256", "a", "b", "c", 32);\n`,
  "sync-async": `import { stat } from "node:fs/promises";\nexport const ok = (path: string) => stat(path);\n`,
};
const libraryPath = (name: string) => `apps/server-effect/src/library/${name}.ts`;

const workspaceSrcRoots = ["apps", "packages", "plugins"].flatMap((group) =>
  readdirSync(join(repoRoot, group), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(group, entry.name, "src"))
    .filter((root) => existsSync(join(repoRoot, root))),
);

const invalidRunPaths = [
  "apps/server-effect/src/library/invalid-run.ts",
  "apps/server-effect/src/db/invalid-run.ts",
  "apps/server-effect/src/http/invalid-run.ts",
  "apps/web/src/app.ts",
  "apps/web/src/effect-pages/invalid-run.ts",
  "apps/web/src/lib/invalid-run.ts",
  "packages/api-client/src/invalid-run.ts",
] as const;

const validRunPaths = [
  "apps/server-effect/src/main.ts",
  "apps/server-effect/src/cli/valid-run.ts",
  "apps/server-effect/src/background/runtime.ts",
  "apps/web/src/main.ts",
  "apps/server-effect/src/library/valid-run.test.ts",
  "packages/api-client/src/generated.ts",
] as const;

const allResults = lintBatch([
  ...invalidRunPaths.map((path) => [path, runSnippet] as const),
  ...validRunPaths.map((path) => [path, runSnippet] as const),
  ["apps/server-effect/src/library/reprovide.ts", invalidReprovide],
  ["apps/web/src/lib/reprovide.ts", invalidReprovide],
  ["apps/server-effect/src/library/reprovide.test.ts", invalidReprovide],
  ["apps/server-effect/src/library/clean.ts", validReprovide],
  ["apps/web/src/effect-pages/catch-if.ts", invalidCatchIf],
  ["apps/web/src/effect-pages/catch-if-valid.ts", validCatchIf],
  ["apps/server-effect/src/auth/facade.ts", invalidFacadeCustom],
  ["apps/web/src/lib/facade.ts", invalidFacadeWeb],
  ["apps/server-effect/src/library/facade.ts", invalidFacadeSuffix],
  ["apps/server-effect/src/library/facade-valid.ts", validFacade],
  ["apps/server-effect/src/repositories/db-promise.ts", invalidDbPromise],
  ["apps/server-effect/src/db/db-promise.ts", invalidDbPromise],
  ["apps/server-effect/src/repositories/db-valid.ts", validDbPromise],
  ["apps/server-effect/src/background/valid-promise.ts", invalidDbPromise],
  ["apps/server-effect/src/media/stream-bad.ts", invalidStream],
  ["apps/server-effect/src/media/stream-ok.ts", validStream],
  ["apps/web/src/effect-pages/loop-bad.ts", invalidLoop],
  ["apps/server-effect/src/library/loop-bad.ts", invalidLoop],
  ["apps/web/src/effect-pages/loop-ok.ts", validLoop],
  ["apps/server-effect/src/media/env-bad.ts", envSnippet],
  ["apps/server-effect/src/auth/server-config.ts", envSnippet],
  ["apps/server-effect/src/cli/env-ok.ts", envSnippet],
  ["apps/server-effect/src/media/env-ok.test.ts", envSnippet],
  ["apps/server-effect/src/http/sql-bad.ts", sqlSnippet],
  ["apps/server-effect/src/http/sql-ok.test.ts", sqlSnippet],
  ["apps/server-effect/src/repositories/sql-ok.ts", sqlSnippet],
  ["apps/server-effect/src/library/throw-bad.ts", invalidThrowGen],
  ["apps/server-effect/src/library/throw-fn-bad.ts", invalidThrowFn],
  ["apps/server-effect/src/library/throw-ok.ts", validThrowTry],
  ["apps/server-effect/src/library/throw-ok.test.ts", invalidThrowGen],
  ["apps/server-effect/src/library/schema-class.ts", invalidSchemaClass],
  ["apps/web/src/lib/schema-tagged.ts", invalidSchemaTagged],
  ["apps/server-effect/src/library/schema-ok.ts", validSchema],
  ["apps/server-effect/src/library/err-bad.ts", invalidErr],
  ["apps/server-effect/src/library/err-ok.ts", validErr],
  ["apps/server-effect/src/library/err-ok.test.ts", invalidErr],
  ["apps/server-effect/src/library/sleep.test.ts", sleepSnippet],
  ["apps/web/src/effect-pages/poll.ts", sleepSnippet],
  ["apps/server-effect/src/acquisition/poll.ts", sleepSnippet],
  ["apps/server-effect/src/background/second.ts", databaseImport],
  ["apps/server-effect/src/federation/peer-client.ts", databaseImport],
  [libraryPath("driver"), driverImport],
  [libraryPath("driver-type"), driverTypeImport],
  ["apps/server-effect/src/http/app.ts", databaseImport],
  ["apps/server-effect/src/cli/driver.ts", driverImport],
  ["apps/server-effect/src/library/driver.test.ts", databaseImport],
  ...Object.entries({ ...slowTransactions, ...quickTransactions }).map(
    ([name, body]) => [libraryPath(name), transactionSnippet(body)] as const,
  ),
  ...Object.entries({ ...blockingCalls, ...harmlessCalls }).map(
    ([name, source]) => [libraryPath(name), source] as const,
  ),
  ["plugins/yt-dlp/src/sync.ts", blockingCalls["sync-named"]],
  ["apps/server-effect/src/cli/sync.ts", blockingCalls["sync-named"]],
  ...workspaceSrcRoots.map((root) => [join(root, "coverage-probe.ts"), invalidThrowGen] as const),
]);

const diagnosticsFor = (relativePath: string): ReadonlyArray<LintDiagnostic> =>
  allResults.get(normalizePath(relativePath)) ?? [];

describe("effect-antislop oxlint rules", () => {
  it("enforces no-domain-effect-run on domain paths and allows outer boundaries and tests", () => {
    for (const invalidPath of invalidRunPaths) {
      expect(diagnosticsFor(invalidPath)).toEqual([
        { code: "effect-antislop(no-domain-effect-run)", severity: "error" },
      ]);
    }
    for (const validPath of validRunPaths) {
      expect(diagnosticsFor(validPath)).toEqual([]);
    }
  });

  it("enforces no-effect-context-reprovide across Effect implementations", () => {
    expect(diagnosticsFor("apps/server-effect/src/library/reprovide.ts")).toEqual([
      { code: "effect-antislop(no-effect-context-reprovide)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/web/src/lib/reprovide.ts")).toEqual([
      { code: "effect-antislop(no-effect-context-reprovide)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/library/reprovide.test.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/library/clean.ts")).toEqual([]);
  });

  it("enforces no-catch-if-tagged-error on instanceof predicates", () => {
    expect(diagnosticsFor("apps/web/src/effect-pages/catch-if.ts")).toEqual([
      { code: "effect-antislop(no-catch-if-tagged-error)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/web/src/effect-pages/catch-if-valid.ts")).toEqual([]);
  });

  it("enforces no-service-flat-map-facade for sonar Context.Service names and suffixes", () => {
    expect(diagnosticsFor("apps/server-effect/src/auth/facade.ts")).toEqual([
      { code: "effect-antislop(no-service-flat-map-facade)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/web/src/lib/facade.ts")).toEqual([
      { code: "effect-antislop(no-service-flat-map-facade)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/library/facade.ts")).toEqual([
      { code: "effect-antislop(no-service-flat-map-facade)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/library/facade-valid.ts")).toEqual([]);
  });

  it("enforces no-fallible-database-promise only in db and repository paths", () => {
    expect(diagnosticsFor("apps/server-effect/src/repositories/db-promise.ts")).toEqual([
      { code: "effect-antislop(no-fallible-database-promise)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/db/db-promise.ts")).toEqual([
      { code: "effect-antislop(no-fallible-database-promise)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/repositories/db-valid.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/background/valid-promise.ts")).toEqual([]);
  });

  it("enforces no-untyped-readable-stream-error across Effect streams", () => {
    expect(diagnosticsFor("apps/server-effect/src/media/stream-bad.ts")).toEqual([
      { code: "effect-antislop(no-untyped-readable-stream-error)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/media/stream-ok.ts")).toEqual([]);
  });

  it("enforces no-sequential-effect-yield-in-loop on domain paths", () => {
    expect(diagnosticsFor("apps/web/src/effect-pages/loop-bad.ts")).toEqual([
      { code: "effect-antislop(no-sequential-effect-yield-in-loop)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/library/loop-bad.ts")).toEqual([
      { code: "effect-antislop(no-sequential-effect-yield-in-loop)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/web/src/effect-pages/loop-ok.ts")).toEqual([]);
  });

  it("enforces no-direct-process-env in server-effect outside server-config, cli, and tests", () => {
    expect(diagnosticsFor("apps/server-effect/src/media/env-bad.ts")).toEqual([
      { code: "effect-antislop(no-direct-process-env)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/auth/server-config.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/cli/env-ok.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/media/env-ok.test.ts")).toEqual([]);
  });

  it("enforces no-sql-in-http-routes outside tests", () => {
    expect(diagnosticsFor("apps/server-effect/src/http/sql-bad.ts")).toEqual([
      { code: "effect-antislop(no-sql-in-http-routes)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/http/sql-ok.test.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/repositories/sql-ok.ts")).toEqual([]);
  });

  it("enforces no-throw-in-effect-gen while allowing throw inside nested Effect.try callbacks", () => {
    expect(diagnosticsFor("apps/server-effect/src/library/throw-bad.ts")).toEqual([
      { code: "effect-antislop(no-throw-in-effect-gen)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/library/throw-fn-bad.ts")).toEqual([
      { code: "effect-antislop(no-throw-in-effect-gen)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/library/throw-ok.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/library/throw-ok.test.ts")).toEqual([]);
  });

  it("enforces no-schema-class for Schema.Class and Schema.TaggedClass", () => {
    expect(diagnosticsFor("apps/server-effect/src/library/schema-class.ts")).toEqual([
      { code: "effect-antislop(no-schema-class)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/web/src/lib/schema-tagged.ts")).toEqual([
      { code: "effect-antislop(no-schema-class)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/library/schema-ok.ts")).toEqual([]);
  });

  it("enforces no-handrolled-error-class in server-effect", () => {
    expect(diagnosticsFor("apps/server-effect/src/library/err-bad.ts")).toEqual([
      { code: "effect-antislop(no-handrolled-error-class)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/library/err-ok.ts")).toEqual([]);
    expect(diagnosticsFor("apps/server-effect/src/library/err-ok.test.ts")).toEqual([]);
  });

  it("enforces no-effect-sleep-in-tests and no-effect-sleep-in-web-pages", () => {
    expect(diagnosticsFor("apps/server-effect/src/library/sleep.test.ts")).toEqual([
      { code: "effect-antislop(no-effect-sleep-in-tests)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/web/src/effect-pages/poll.ts")).toEqual([
      { code: "effect-antislop(no-effect-sleep-in-web-pages)", severity: "error" },
    ]);
    expect(diagnosticsFor("apps/server-effect/src/acquisition/poll.ts")).toEqual([]);
  });

  it("enforces no-second-database-connection outside the modules that own the connection", () => {
    for (const path of [
      "apps/server-effect/src/background/second.ts",
      "apps/server-effect/src/federation/peer-client.ts",
      libraryPath("driver"),
    ]) {
      expect(diagnosticsFor(path), path).toEqual([
        { code: "effect-antislop(no-second-database-connection)", severity: "error" },
      ]);
    }
    for (const path of [
      libraryPath("driver-type"),
      "apps/server-effect/src/http/app.ts",
      "apps/server-effect/src/cli/driver.ts",
      "apps/server-effect/src/library/driver.test.ts",
    ]) {
      expect(diagnosticsFor(path), path).toEqual([]);
    }
  });

  it("enforces no-slow-work-in-transaction through helpers of the same file", () => {
    for (const name of Object.keys(slowTransactions)) {
      expect(diagnosticsFor(libraryPath(name)), name).toEqual([
        { code: "effect-antislop(no-slow-work-in-transaction)", severity: "error" },
      ]);
    }
    for (const name of Object.keys(quickTransactions)) {
      expect(diagnosticsFor(libraryPath(name)), name).toEqual([]);
    }
  });

  it("enforces no-blocking-node-call inside functions, not at startup or in commands", () => {
    for (const path of [
      ...Object.keys(blockingCalls).map(libraryPath),
      "plugins/yt-dlp/src/sync.ts",
    ]) {
      expect(diagnosticsFor(path), path).toEqual([
        { code: "effect-antislop(no-blocking-node-call)", severity: "error" },
      ]);
    }
    for (const path of [
      ...Object.keys(harmlessCalls).map(libraryPath),
      "apps/server-effect/src/cli/sync.ts",
    ]) {
      expect(diagnosticsFor(path), path).toEqual([]);
    }
  });

  it("requires every workspace src root to be in scope", () => {
    expect(workspaceSrcRoots.length).toBeGreaterThan(0);
    for (const root of workspaceSrcRoots) {
      expect(diagnosticsFor(join(root, "coverage-probe.ts")), root).toEqual([
        { code: "effect-antislop(no-throw-in-effect-gen)", severity: "error" },
      ]);
    }
  });
});
