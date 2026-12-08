import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bin = (name: string): string => resolve(repoRoot, "node_modules/.bin", name);

interface CheckTask {
  readonly name: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

const fastTasks: ReadonlyArray<CheckTask> = [
  {
    name: "lint:effect",
    command: bin("oxlint"),
    args: [
      "--config",
      "tools/oxlint/effect-antislop.json",
      "--deny-warnings",
      "apps",
      "packages",
      "plugins",
    ],
  },
  {
    name: "lint:effect:ast",
    command: bin("ast-grep"),
    args: ["scan", "--config", "tools/ast-grep/sgconfig.yml", "apps", "packages", "plugins"],
  },
  {
    name: "test:effect:ast",
    command: bin("ast-grep"),
    args: ["test", "--config", "tools/ast-grep/sgconfig.yml", "--skip-snapshot-tests"],
  },
  { name: "fmt:check", command: bin("oxfmt"), args: ["--check", "."] },
  { name: "check:contract", command: "ruby", args: ["scripts/check-contract.rb"] },
];

const fullCoreTasks: ReadonlyArray<CheckTask> = [
  {
    name: "lint",
    command: bin("oxlint"),
    args: ["--type-check", "--type-aware", "--deny-warnings", "."],
  },
  {
    name: "lint:effect:tsgo",
    command: bin("effect-tsgo"),
    args: [
      "oxlint",
      "--config",
      "tools/oxlint/effect-tsgo.json",
      "--type-aware",
      "--deny-warnings",
      "apps",
      "packages",
      "plugins",
    ],
  },
  { name: "typecheck", command: process.execPath, args: ["scripts/typecheck.ts"] },
  { name: "test", command: bin("vitest"), args: ["run", "--silent"] },
];

interface TaskResult {
  readonly name: string;
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly millis: number;
}

const runTask = (task: CheckTask): Promise<TaskResult> =>
  new Promise((resolvePromise) => {
    const started = performance.now();
    const child = spawn(task.command, [...task.args], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      resolvePromise({
        name: task.name,
        code: code ?? 1,
        stdout,
        stderr,
        millis: Math.round(performance.now() - started),
      });
    });
  });

const startedAll = performance.now();
const fastResults = await Promise.all(fastTasks.map(runTask));
const fullCoreResults: Array<TaskResult> = [];
for (const task of fullCoreTasks) {
  fullCoreResults.push(await runTask(task));
}
const results = [...fastResults, ...fullCoreResults];
const totalMillis = Math.round(performance.now() - startedAll);

let failed = false;
for (const result of results) {
  const status = result.code === 0 ? "ok" : `FAIL(${result.code})`;
  process.stdout.write(
    `[${status}] ${result.name.padEnd(16)} ${String(result.millis).padStart(6)} ms\n`,
  );
  if (result.code !== 0) {
    failed = true;
    if (result.stdout.length > 0) process.stderr.write(result.stdout);
    if (result.stderr.length > 0) process.stderr.write(result.stderr);
  }
}
process.stdout.write(`total: ${totalMillis} ms\n`);
if (failed) process.exitCode = 1;
