import { execFile } from "node:child_process";
import { stat, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const baseUrl = process.env["SONAR_BASE_URL"] ?? "http://127.0.0.1:8080";
const username = process.env["SONAR_BENCH_USER"] ?? "arena";
const password = process.env["SONAR_BENCH_PASSWORD"] ?? "arena-password";
const databasePath = process.env["SONAR_DB_PATH"];
const serverPid = process.env["SONAR_PID"];
const outputDirectory = resolve(import.meta.dirname, "../../../docs/spec/arena-data");

let cookie = "";
let csrf = "";

const percentile = (values: ReadonlyArray<number>, ratio: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.floor(ratio * sorted.length));
  return Math.round((sorted[index] ?? 0) * 10) / 10;
};

const api = async (
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> => {
  const headers: Record<string, string> = {};
  if (cookie.length > 0) headers["cookie"] = cookie;
  if (method !== "GET" && csrf.length > 0) headers["x-sonar-csrf"] = csrf;
  if (body !== undefined) headers["content-type"] = "application/json";
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await fetch(`${baseUrl}${path}`, init);
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    json = null;
  }
  if (path.includes("/auth/setup") || path.includes("/auth/login")) {
    const session = response.headers
      .getSetCookie()
      .find((value) => value.startsWith("sonar_session="));
    if (session !== undefined) cookie = session.split(";")[0] ?? "";
    if (json !== null && typeof json === "object" && "csrfToken" in json) {
      const token = (json as { csrfToken?: unknown }).csrfToken;
      if (typeof token === "string") csrf = token;
    }
  }
  return { status: response.status, json };
};

const authenticate = async (): Promise<boolean> => {
  const status = await api("GET", "/api/v1/auth/status");
  const fresh =
    status.json !== null &&
    typeof status.json === "object" &&
    "setupRequired" in status.json &&
    (status.json as { setupRequired?: unknown }).setupRequired === true;
  if (fresh) {
    const setup = await api("POST", "/api/v1/auth/setup", { username, password });
    return setup.status === 201;
  }
  const login = await api("POST", "/api/v1/auth/login", { username, password });
  return login.status === 200;
};

interface ScanMeasurement {
  readonly millis: number;
  readonly timings: unknown;
}

const scan = async (): Promise<ScanMeasurement> => {
  const started = performance.now();
  const accepted = await api("POST", "/api/v1/library/scan", {});
  if (accepted.status !== 202) throw new Error(`scan answered ${accepted.status}`);
  const acceptedBody = accepted.json;
  const jobId =
    acceptedBody !== null && typeof acceptedBody === "object" && "id" in acceptedBody
      ? acceptedBody.id
      : null;
  if (typeof jobId !== "string") throw new Error("scan did not return a job id");
  for (let attempt = 0; attempt < 3600; attempt += 1) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    const job = await api("GET", `/api/v1/jobs/${jobId}`);
    const body = job.json;
    const state = body !== null && typeof body === "object" && "state" in body ? body.state : null;
    if (state === "succeeded") {
      const result =
        body !== null && typeof body === "object" && "result" in body ? body.result : null;
      const timings =
        result !== null && typeof result === "object" && "timings" in result
          ? (result as { timings?: unknown }).timings
          : null;
      return { millis: Math.round(performance.now() - started), timings };
    }
    if (state === "failed" || state === "canceled") {
      throw new Error(`scan finished as ${String(state)}`);
    }
  }
  throw new Error("scan did not finish within the benchmark window");
};

const trackIds = async (limit: number): Promise<ReadonlyArray<string>> => {
  const response = await api("GET", `/api/v1/tracks?limit=${limit}&sort=addedAt`);
  if (response.json === null || typeof response.json !== "object") return [];
  const items = (response.json as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => (typeof item === "object" && item !== null && "id" in item ? item.id : null))
    .filter((id): id is string => typeof id === "string");
};

const fetchFirstByte = async (trackId: string): Promise<number> => {
  const started = performance.now();
  const response = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    headers: { cookie, range: "bytes=0-65535" },
  });
  const reader = response.body?.getReader();
  if (reader === undefined) return performance.now() - started;
  await reader.read();
  const elapsed = performance.now() - started;
  await reader.cancel();
  return elapsed;
};

const downloadBytes = async (trackId: string): Promise<{ bytes: number; millis: number }> => {
  const started = performance.now();
  const response = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, { headers: { cookie } });
  const buffer = await response.arrayBuffer();
  return { bytes: buffer.byteLength, millis: performance.now() - started };
};

const processRssKb = async (): Promise<number | null> => {
  if (serverPid === undefined) return null;
  return new Promise((resolvePromise) => {
    execFile("ps", ["-o", "rss=", "-p", serverPid], (error, stdout) => {
      if (error) {
        resolvePromise(null);
        return;
      }
      const value = Number.parseInt(stdout.trim(), 10);
      resolvePromise(Number.isNaN(value) ? null : value);
    });
  });
};

const stats = async (): Promise<{ tracks: number; albums: number; artists: number }> => {
  const response = await api("GET", "/api/v1/library/stats");
  const body = response.json !== null && typeof response.json === "object" ? response.json : {};
  const value = (key: string): number => {
    const raw = (body as Record<string, unknown>)[key];
    return typeof raw === "number" ? raw : 0;
  };
  return { tracks: value("tracks"), albums: value("albums"), artists: value("artists") };
};

const main = async (): Promise<void> => {
  const idleRssKb = await processRssKb();
  if (!(await authenticate())) throw new Error("cannot authenticate against the backend");
  const counting = await stats();
  const coldScan = counting.tracks === 0 ? await scan() : null;
  const warmScan = await scan();
  const coldScanMillis = coldScan?.millis ?? null;
  const warmScanMillis = warmScan.millis;
  const imported = await stats();

  const ids = await trackIds(20);
  if (ids.length === 0) throw new Error("no tracks to measure, run a scan first");

  const apiLatencies: number[] = [];
  for (let index = 0; index < 60; index += 1) {
    const path = index % 2 === 0 ? "/api/v1/tracks?limit=50" : "/api/v1/search?q=track";
    const started = performance.now();
    await api("GET", path);
    apiLatencies.push(performance.now() - started);
  }

  const firstBytes: number[] = [];
  for (const id of ids) firstBytes.push(await fetchFirstByte(id));

  const downloads: Array<{ bytes: number; millis: number }> = [];
  for (let index = 0; index < 5; index += 1) {
    downloads.push(await downloadBytes(ids[index % ids.length] ?? ids[0] ?? ""));
  }

  const totalBytes = downloads.reduce((sum, download) => sum + download.bytes, 0);
  const totalMillis = downloads.reduce((sum, download) => sum + download.millis, 0);
  const megabytesPerSecond =
    totalMillis === 0 ? 0 : totalBytes / 1024 / 1024 / (totalMillis / 1000);

  const databaseBytes =
    databasePath === undefined
      ? null
      : await stat(databasePath).then(
          (info) => info.size,
          () => null,
        );

  const report = {
    backend: "server-effect",
    measuredAt: new Date().toISOString(),
    baseUrl,
    library: imported,
    scan: {
      coldMillis: coldScanMillis,
      warmMillis: warmScanMillis,
      coldTimings: coldScan?.timings ?? null,
      warmTimings: warmScan.timings,
    },
    api: {
      samples: apiLatencies.length,
      p50Millis: percentile(apiLatencies, 0.5),
      p95Millis: percentile(apiLatencies, 0.95),
      maxMillis: Math.round(Math.max(...apiLatencies) * 10) / 10,
    },
    stream: {
      firstByteSamples: firstBytes.length,
      firstByteP50Millis: percentile(firstBytes, 0.5),
      firstByteP95Millis: percentile(firstBytes, 0.95),
      megabytesPerSecond: Math.round(megabytesPerSecond * 100) / 100,
    },
    resources: {
      databaseBytes,
      idleRssKb,
      postScanRssKb: await processRssKb(),
    },
  };

  await mkdir(outputDirectory, { recursive: true });
  const target = join(outputDirectory, "backend-a.json");
  await writeFile(target, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`report: ${target}\n`);
};

await main();
