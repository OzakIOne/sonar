import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadContract, validateResponse } from "./contract.ts";

const baseUrl = process.env["SONAR_BASE_URL"] ?? "http://127.0.0.1:8080";
const reportPath = resolve(import.meta.dirname, "../report/conformance.json");

interface Result {
  readonly name: string;
  readonly ok: boolean;
  readonly detail?: string;
}

const results: Result[] = [];
let cookie = "";
let csrf = "";

const asArray = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);
const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Error(message);
};

const deepEqual = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

interface CallOptions {
  readonly body?: unknown;
  readonly mutate?: boolean;
}

interface CallResult {
  readonly status: number;
  readonly headers: Headers;
  readonly json: unknown;
  readonly text: string;
}

const call = async (
  method: string,
  path: string,
  options: CallOptions = {},
): Promise<CallResult> => {
  const headers: Record<string, string> = {};
  if (cookie.length > 0) headers["cookie"] = cookie;
  if (options.mutate === true && csrf.length > 0) headers["x-sonar-csrf"] = csrf;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  const response = await fetch(`${baseUrl}${path}`, init);
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    json = null;
  }
  if (path === "/api/v1/auth/setup" || path === "/api/v1/auth/login") {
    const cookies = response.headers.getSetCookie();
    const session = cookies.find((value) => value.startsWith("sonar_session="));
    if (session !== undefined) cookie = session.split(";")[0] ?? "";
    if (json !== null && typeof json === "object" && "csrfToken" in json) {
      const token = (json as { csrfToken?: unknown }).csrfToken;
      if (typeof token === "string") csrf = token;
    }
  }
  return { status: response.status, headers: response.headers, json, text };
};

const expectSchema = (
  operationId: string,
  status: number,
  body: unknown,
  contentType?: string,
): void => {
  const validation = validateResponse(operationId, status, body, contentType);
  assert(
    validation.errors.length === 0,
    `${operationId} ${status} schema: ${validation.errors.join("; ")}`,
  );
};

const check = async (name: string, run: () => Promise<void>): Promise<void> => {
  try {
    await run();
    results.push({ name, ok: true });
    process.stdout.write(`ok   ${name}\n`);
  } catch (error) {
    results.push({ name, ok: false, detail: String(error) });
    process.stdout.write(`FAIL ${name}: ${String(error)}\n`);
  }
};

const setupSession = async (): Promise<void> => {
  const status = await call("GET", "/api/v1/auth/status");
  assert(status.status === 200, "auth status must answer 200");
  assert(
    status.json !== null &&
      typeof status.json === "object" &&
      "setupRequired" in status.json &&
      (status.json as { setupRequired?: unknown }).setupRequired === true,
    "server is not fresh: run conformance against a new database",
  );
  const setup = await call("POST", "/api/v1/auth/setup", {
    body: { username: "conformance", password: "conformance-password" },
  });
  assert(setup.status === 201, `setup answered ${setup.status}`);
};

await check("contract: served document equals the frozen file", async () => {
  const response = await call("GET", "/openapi.json");
  assert(response.status === 200, `openapi answered ${response.status}`);
  assert(deepEqual(response.json, loadContract()), "served contract differs from the frozen file");
});

await check("auth: fresh server requires setup", async () => {
  await setupSession();
});

await check("auth: setup is single-use", async () => {
  const again = await call("POST", "/api/v1/auth/setup", {
    body: { username: "other", password: "another-password" },
  });
  assert(again.status === 409, `second setup answered ${again.status}`);
});

await check("auth: me without cookie is 401 problem+json", async () => {
  const saved = cookie;
  cookie = "";
  const response = await call("GET", "/api/v1/auth/me");
  cookie = saved;
  assert(response.status === 401, `me answered ${response.status}`);
  assert(
    response.headers.get("content-type")?.includes("application/problem+json") === true,
    "missing problem+json",
  );
  assert(
    response.json !== null && typeof response.json === "object" && "code" in response.json,
    "missing code",
  );
});

await check("auth: wrong password is 401", async () => {
  const response = await call("POST", "/api/v1/auth/login", {
    body: { username: "conformance", password: "wrong" },
  });
  assert(response.status === 401, `login answered ${response.status}`);
});

await check("auth: csrf is required on mutations", async () => {
  const saved = csrf;
  csrf = "";
  const response = await call("POST", "/api/v1/auth/logout", { mutate: true });
  csrf = saved;
  assert(response.status === 403, `logout without csrf answered ${response.status}`);
});

await check("library: scan imports the fixtures", async () => {
  const scan = await call("POST", "/api/v1/library/scan?wait=true", { mutate: true });
  assert(scan.status === 200, `scan answered ${scan.status}`);
  const job = scan.json;
  assert(job !== null && typeof job === "object" && "state" in job, "scan did not return a job");
  assert((job as { state?: unknown }).state === "succeeded", "scan job did not succeed");
});

await check("library: stats match the fixtures", async () => {
  const response = await call("GET", "/api/v1/library/stats");
  assert(response.status === 200, `stats answered ${response.status}`);
  expectSchema("getLibraryStats", 200, response.json);
  const stats = response.json as Record<string, unknown>;
  assert(stats["tracks"] === 12, `tracks=${String(stats["tracks"])}`);
  assert(stats["albums"] === 3, `albums=${String(stats["albums"])}`);
  assert(stats["artists"] === 4, `artists=${String(stats["artists"])}`);
});

await check("library: pagination is stable", async () => {
  const response = await call("GET", "/api/v1/tracks?limit=5&offset=5&sort=title");
  assert(response.status === 200, `tracks answered ${response.status}`);
  expectSchema("listTracks", 200, response.json);
  const body = response.json as Record<string, unknown>;
  assert(body["total"] === 12, `total=${String(body["total"])}`);
  assert(Array.isArray(body["items"]) && body["items"].length === 5, "expected 5 items");
});

await check("library: invalid sort is 422", async () => {
  const response = await call("GET", "/api/v1/tracks?sort=bogus");
  assert(response.status === 422, `sort answered ${response.status}`);
  const body = response.json as Record<string, unknown>;
  assert(body["code"] === "invalid_sort", `code=${String(body["code"])}`);
});

await check("library: limit above 200 is 422", async () => {
  const response = await call("GET", "/api/v1/tracks?limit=500");
  assert(response.status === 422, `limit answered ${response.status}`);
});

await check("library: unknown track is 404 problem+json", async () => {
  const response = await call("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000999");
  assert(response.status === 404, `missing track answered ${response.status}`);
  expectSchema("getTrack", 404, response.json, "application/problem+json");
});

await check("search: accent insensitive across types", async () => {
  const response = await call("GET", "/api/v1/search?q=etienne");
  assert(response.status === 200, `search answered ${response.status}`);
  expectSchema("search", 200, response.json);
  const body = response.json as Record<string, unknown>;
  const artists = body["artists"] as Record<string, unknown>;
  assert(Number(artists["total"]) >= 1, "accent-insensitive artist search failed");
});

let trackId = "";

await check("stream: range, HEAD, 304 and 416", async () => {
  const list = await call("GET", "/api/v1/tracks?limit=1");
  const items = asArray(asRecord(list.json)["items"]);
  assert(items.length === 1, "no track to stream");
  const first = asRecord(items[0]);
  trackId = String(first["id"]);
  expectSchema("getTrack", 200, first);

  const full = await call("GET", `/api/v1/stream/${trackId}`);
  assert(full.status === 200, `stream answered ${full.status}`);
  const etag = full.headers.get("etag");
  assert(etag !== null, "missing etag");

  const partial = await call("GET", `/api/v1/stream/${trackId}`);
  assert(partial.status === 200, "second stream failed");

  const ranged = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    headers: { cookie, range: "bytes=0-99" },
  });
  assert(ranged.status === 206, `range answered ${ranged.status}`);
  assert(
    ranged.headers.get("content-range")?.startsWith("bytes 0-99/") === true,
    "bad content-range",
  );
  assert((await ranged.arrayBuffer()).byteLength === 100, "range length mismatch");

  const invalid = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    headers: { cookie, range: "bytes=999999999-" },
  });
  assert(invalid.status === 416, `invalid range answered ${invalid.status}`);

  const cached = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    headers: { cookie, "if-none-match": etag ?? "" },
  });
  assert(cached.status === 304, `if-none-match answered ${cached.status}`);

  const head = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    method: "HEAD",
    headers: { cookie },
  });
  assert(head.status === 200, `HEAD answered ${head.status}`);
  assert(head.headers.get("content-length") !== null, "HEAD missing content-length");
});

await check("stream: transcode produces audio/mp4", async () => {
  const response = await fetch(`${baseUrl}/api/v1/stream/${trackId}?format=aac&maxBitrate=128`, {
    headers: { cookie },
  });
  assert(response.status === 200, `transcode answered ${response.status}`);
  assert(
    response.headers.get("content-type")?.includes("audio/mp4") === true,
    "wrong transcode type",
  );
  assert((await response.arrayBuffer()).byteLength > 0, "empty transcode");
});

await check("cover: album art is served", async () => {
  const albums = await call("GET", "/api/v1/albums?q=nuit");
  const body = asRecord(albums.json);
  const items = asArray(body["items"]);
  assert(items.length >= 1, "no album found");
  const coverId = asRecord(items[0])["coverId"];
  assert(typeof coverId === "string", "album has no coverId");
  const cover = await fetch(`${baseUrl}/api/v1/cover/album/${coverId}`, { headers: { cookie } });
  assert(cover.status === 200, `cover answered ${cover.status}`);
  assert(cover.headers.get("content-type")?.includes("image/") === true, "cover is not an image");
});

await check("jobs: scan job is queryable", async () => {
  const list = await call("GET", "/api/v1/jobs");
  assert(list.status === 200, `jobs answered ${list.status}`);
  expectSchema("listJobs", 200, list.json);
  const body = asRecord(list.json);
  assert(Number(body["total"]) >= 1, "no job recorded");
  const items = asArray(body["items"]);
  const jobId = asRecord(items[0])["id"];
  const one = await call("GET", `/api/v1/jobs/${String(jobId)}`);
  assert(one.status === 200, `job answered ${one.status}`);
  const missing = await call("GET", "/api/v1/jobs/00000000-0000-7000-8000-000000000999");
  assert(missing.status === 404, `unknown job answered ${missing.status}`);
});

await check("auth: logout revokes the session", async () => {
  const logout = await call("POST", "/api/v1/auth/logout", { mutate: true });
  assert(logout.status === 204, `logout answered ${logout.status}`);
  const saved = cookie;
  cookie = saved;
  const me = await call("GET", "/api/v1/auth/me");
  assert(me.status === 401, `me after logout answered ${me.status}`);
});

const failed = results.filter((result) => !result.ok);
await mkdir(resolve(import.meta.dirname, "../report"), { recursive: true });
await writeFile(
  reportPath,
  `${JSON.stringify({ baseUrl, ranAt: new Date().toISOString(), total: results.length, failed: failed.length, results }, null, 2)}\n`,
);
process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
process.stdout.write(`report: ${reportPath}\n`);
if (failed.length > 0) process.exitCode = 1;
