import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tscBin = resolve(repoRoot, "node_modules/.bin/tsc");

const fastProjects = [
  "apps/server-effect/tsconfig.json",
  "packages/api-client/tsconfig.json",
  "plugins/tsconfig.json",
  "apps/mcp/tsconfig.json",
  "packages/conformance/tsconfig.json",
  "packages/i18n/tsconfig.json",
  "scripts/tsconfig.json",
  "packages/contract/tsconfig.json",
] as const;

const largeProjects = ["apps/web/tsconfig.json", "packages/web-e2e/tsconfig.json"] as const;

interface ProjectResult {
  readonly project: string;
  readonly code: number;
  readonly output: string;
  readonly millis: number;
}

const runProject = (project: string): Promise<ProjectResult> =>
  new Promise((resolvePromise) => {
    const started = performance.now();
    const child = spawn(tscBin, ["--noEmit", "-p", project], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      resolvePromise({
        project,
        code: code ?? 1,
        output,
        millis: Math.round(performance.now() - started),
      });
    });
  });

const fastResults = await Promise.all(fastProjects.map(runProject));
const largeResults: Array<ProjectResult> = [];
for (const project of largeProjects) {
  largeResults.push(await runProject(project));
}
const results = [...fastResults, ...largeResults];
let failed = false;
for (const result of results) {
  if (result.code !== 0) {
    failed = true;
    process.stderr.write(`typecheck failed: ${result.project} (${result.millis}ms)\n`);
    if (result.output.length > 0) process.stderr.write(result.output);
  }
}
if (failed) process.exit(1);
