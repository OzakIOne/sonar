import { Predicate } from "effect";
import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const packageDir = resolve(import.meta.dirname, "..");
const repoRoot = resolve(packageDir, "../..");
const fixturesEntry = resolve(import.meta.dirname, "fixtures.ts");
const suiteEntry = resolve(import.meta.dirname, "main.ts");
const serverEntry = resolve(repoRoot, "apps/server-effect/src/main.ts");

const runNode = ({
  entry,
  env,
}: {
  readonly entry: string;
  readonly env: NodeJS.ProcessEnv;
}): Promise<number> =>
  new Promise((resolveExit, reject) => {
    const child = spawn(process.execPath, [entry], { env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal !== null) {
        resolveExit(1);
        return;
      }
      resolveExit(code ?? 1);
    });
  });

const findFreePort = (): Promise<number> =>
  new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || Predicate.isString(address)) {
        probe.close(() => reject(new Error("Could not allocate an ephemeral port")));
        return;
      }
      const { port } = address;
      probe.close((error) => {
        if (error !== undefined) {
          reject(error);
          return;
        }
        resolvePort(port);
      });
    });
  });

const waitForHealth = async ({
  baseUrl,
  server,
  logs,
}: {
  readonly baseUrl: string;
  readonly server: ChildProcess;
  readonly logs: ReadonlyArray<string>;
}): Promise<void> => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) {
      throw new Error(`Disposable server exited early (${server.exitCode}):\n${logs.join("")}`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      await delay(500);
      continue;
    }
    await delay(500);
  }
  throw new Error(`Disposable server did not become healthy at ${baseUrl}:\n${logs.join("")}`);
};

const stopServer = async (server: ChildProcess): Promise<void> => {
  if (server.exitCode !== null || server.killed) return;
  const exited = new Promise<void>((resolveExited) => {
    server.once("exit", () => resolveExited());
  });
  server.kill("SIGTERM");
  await Promise.race([
    exited,
    delay(5_000).then(() => {
      if (server.exitCode === null) server.kill("SIGKILL");
    }),
  ]);
};

const main = async (): Promise<void> => {
  const existingUrl = process.env["SONAR_BASE_URL"];
  if (existingUrl !== undefined && existingUrl.length > 0) {
    process.exitCode = await runNode({ entry: suiteEntry, env: process.env });
    return;
  }

  const fixtureCode = await runNode({ entry: fixturesEntry, env: process.env });
  if (fixtureCode !== 0) {
    process.exitCode = fixtureCode;
    return;
  }

  const workDir = await mkdtemp(join(tmpdir(), "sonar-conformance-"));
  const inboxDir = join(workDir, "inbox");
  const libraryDir = join(workDir, "library");
  const cacheDir = join(workDir, "cache");
  let server: ChildProcess | undefined;

  const cleanup = async (): Promise<void> => {
    if (server !== undefined) await stopServer(server);
    await rm(workDir, { recursive: true, force: true });
  };

  const handleSignal = (): void => {
    void cleanup().finally(() => {
      process.exit(130);
    });
  };
  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);

  try {
    await Promise.all([
      mkdir(inboxDir, { recursive: true }),
      mkdir(libraryDir, { recursive: true }),
      mkdir(cacheDir, { recursive: true }),
    ]);
    await cp(resolve(packageDir, "fixtures/library"), inboxDir, { recursive: true });

    const port = await findFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const serverLogs: string[] = [];

    server = spawn(process.execPath, [serverEntry], {
      cwd: repoRoot,
      env: {
        ...process.env,
        SONAR_DATA_DIR: workDir,
        SONAR_DB_PATH: join(workDir, "sonar.db"),
        SONAR_INBOX_DIR: inboxDir,
        SONAR_ACQUISITION_MANIFEST: resolve(packageDir, "fixtures/acquisition/manifest.json"),
        SONAR_IMPORT_DIR: resolve(packageDir, "fixtures/import"),
        SONAR_SCROBBLE_OFFLINE: "1",
        SONAR_SEARCH_PROVIDERS: "",
        SONAR_LIBRARY_DIR: libraryDir,
        SONAR_CACHE_DIR: cacheDir,
        SONAR_PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout?.on("data", (chunk: Buffer) => {
      serverLogs.push(chunk.toString("utf8"));
    });
    server.stderr?.on("data", (chunk: Buffer) => {
      serverLogs.push(chunk.toString("utf8"));
    });

    await waitForHealth({ baseUrl, server, logs: serverLogs });

    const suiteCode = await runNode({
      entry: suiteEntry,
      env: { ...process.env, SONAR_BASE_URL: baseUrl },
    });
    if (suiteCode !== 0) {
      if (serverLogs.length > 0) {
        process.stderr.write(`\n--- disposable server log ---\n${serverLogs.join("")}`);
      }
      process.exitCode = suiteCode;
    }
  } finally {
    process.off("SIGINT", handleSignal);
    process.off("SIGTERM", handleSignal);
    await cleanup();
  }
};

await main();
