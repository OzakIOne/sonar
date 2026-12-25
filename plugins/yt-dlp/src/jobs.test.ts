import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { jobsRoot } from "./config.ts";
import type { PluginContext } from "../../../packages/contract/src/plugin.ts";
import plugin from "../plugin.ts";
import { awaitJobEnd, cancelJob, clearFinishedJobs, listJobs, startJob } from "./jobs.ts";
import type { JobRequest } from "./protocol.ts";

const originalDataDir = process.env["SONAR_DATA_DIR"];
const originalUv = process.env["SONAR_YTDLP_UV"];
const roots: string[] = [];
const helpers: Array<number> = [];
let inboxDir = "";

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "sonar-ytdlp-jobs-"));
  roots.push(root);
  process.env["SONAR_DATA_DIR"] = root;
  inboxDir = join(root, "inbox");
});

afterEach(async () => {
  if (originalDataDir === undefined) delete process.env["SONAR_DATA_DIR"];
  else process.env["SONAR_DATA_DIR"] = originalDataDir;
  if (originalUv === undefined) delete process.env["SONAR_YTDLP_UV"];
  else process.env["SONAR_YTDLP_UV"] = originalUv;
  for (const pid of helpers.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      continue;
    }
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const request: JobRequest = {
  url: "https://example.org/watch?v=abc",
  audioFormat: "best",
  mediaMode: "audio",
  videoFormat: "mp4",
  playlist: false,
  embedMetadata: true,
  embedThumbnail: true,
  cookieFile: null,
  proxy: null,
  retries: 3,
};

const fakeUv = async (body: string): Promise<void> => {
  const root = roots[0] ?? tmpdir();
  const path = join(root, "uv");
  const probe = 'if [ "$1" = "--version" ]; then echo "uv test"; exit 0; fi\n';
  await writeFile(path, "#!/bin/sh\n" + probe + body, "utf8");
  await chmod(path, 0o755);
  process.env["SONAR_YTDLP_UV"] = path;
};

const craft = async (
  id: string,
  record: Record<string, unknown>,
  extras: { readonly progress?: unknown; readonly result?: unknown } = {},
): Promise<string> => {
  const directory = join(jobsRoot(), id);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "job.json"), JSON.stringify(record), "utf8");
  if (extras.progress !== undefined) {
    await writeFile(join(directory, "progress.json"), JSON.stringify(extras.progress), "utf8");
  }
  if (extras.result !== undefined) {
    await writeFile(join(directory, "result.json"), JSON.stringify(extras.result), "utf8");
  }
  return directory;
};

const recordOf = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  url: "https://example.org/watch?v=abc",
  pid: 999_999,
  startedAt: new Date().toISOString(),
  inboxDir: "/tmp/inbox",
  cancelledAt: null,
  ...overrides,
});

const doneResult = (files: ReadonlyArray<string>) => ({
  ok: true,
  startedAt: "2026-01-01T00:00:00Z",
  finishedAt: "2026-01-01T00:00:05Z",
  item: {
    id: "abc",
    title: "Song",
    artist: "Band",
    album: "Record",
    durationMs: 213_000,
    uploadDate: null,
    isLive: false,
    webpageUrl: null,
    thumbnailUrl: null,
    extractor: "Youtube",
    files,
  },
});

const liveProcess = (): number => {
  const child = spawn("sleep", ["30"], { stdio: "ignore" });
  const pid = child.pid ?? 0;
  helpers.push(pid);
  return pid;
};

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (predicate: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for the job");
};

describe("yt-dlp jobs", () => {
  test("reports a finished job with its files", async () => {
    await craft("finished", recordOf("finished"), { result: doneResult(["/inbox/Song.m4a"]) });
    const views = await Effect.runPromise(listJobs());
    expect(views[0]).toMatchObject({ id: "finished", state: "done", files: ["/inbox/Song.m4a"] });
  });

  test("reports a failed job with the worker error", async () => {
    await craft("failed", recordOf("failed"), {
      result: {
        ok: false,
        startedAt: "2026-01-01T00:00:00Z",
        finishedAt: "2026-01-01T00:00:02Z",
        code: "download_failed",
        message: "HTTP Error 404",
      },
    });
    const views = await Effect.runPromise(listJobs());
    expect(views[0]).toMatchObject({ id: "failed", state: "failed" });
    expect(views[0]?.error).toContain("HTTP Error 404");
  });

  test("treats a dead process without a result as failed", async () => {
    await craft("orphan", recordOf("orphan"));
    const views = await Effect.runPromise(listJobs());
    expect(views[0]).toMatchObject({ id: "orphan", state: "failed" });
    expect(views[0]?.error).toContain("without writing a result");
  });

  test("cancels a job and reports the stop", async () => {
    await craft("dead", recordOf("dead", { cancelledAt: "2026-01-01T00:00:03Z" }));
    const views = await Effect.runPromise(listJobs());
    expect(views[0]?.state).toBe("cancelled");
  });

  test("refuses to cancel an unknown job", async () => {
    const failure = await Effect.runPromise(Effect.flip(cancelJob("nope")));
    expect(failure.code).toBe("not_found");
  });

  test("refuses to cancel a finished job even when its pid is still alive", async () => {
    const pid = liveProcess();
    const id = randomUUID();
    await craft(id, recordOf(id, { pid }), { result: doneResult(["/inbox/Song.m4a"]) });
    const outcome = await Effect.runPromise(cancelJob(id));
    expect(outcome).toEqual({ cancelled: false });
    expect(alive(pid)).toBe(true);
  });

  test("reports a silent but live job as stalled without blocking new downloads", async () => {
    const pid = liveProcess();
    await craft("silent", recordOf("silent", { pid }), {
      progress: {
        status: "downloading",
        downloadedBytes: 10,
        totalBytes: 100,
        speed: null,
        etaSeconds: null,
        filename: null,
        postprocessor: null,
        message: null,
        updatedAt: new Date(Date.now() - 40 * 60_000).toISOString(),
      },
    });
    const views = await Effect.runPromise(listJobs());
    expect(views[0]).toMatchObject({ id: "silent", state: "running", stalled: true });

    await fakeUv("exit 0\n");
    const started = await Effect.runPromise(startJob({ request, concurrency: 1, inboxDir }));
    expect(started.jobId).toHaveLength(36);
  });

  test("refuses to signal a worker that has been silent for longer than the stale window", async () => {
    const pid = liveProcess();
    const id = "0f0f0f0f-0000-4000-8000-000000000000";
    await craft(id, recordOf(id, { pid }), {
      progress: {
        status: "downloading",
        downloadedBytes: 10,
        totalBytes: 100,
        speed: null,
        etaSeconds: null,
        filename: null,
        postprocessor: null,
        message: null,
        updatedAt: new Date(Date.now() - 40 * 60_000).toISOString(),
      },
    });
    const outcome = await Effect.runPromise(cancelJob(id));
    expect(outcome).toEqual({ cancelled: false });
    expect(alive(pid)).toBe(true);
  });

  test("stops the whole worker process group on cancel", async () => {
    const root = roots[0] ?? tmpdir();
    await fakeUv(
      ["for last do :; done", "sleep 30 &", 'echo $! > "$last/child.pid"', "wait", ""].join("\n"),
    );
    const started = await Effect.runPromise(startJob({ request, concurrency: 1, inboxDir }));
    const childPidFile = join(root, "plugins", "yt-dlp", "jobs", started.jobId, "child.pid");

    const readChildPid = async (): Promise<string> =>
      readFile(childPidFile, "utf8").catch(() => "");
    await waitFor(async () => (await readChildPid()).trim().length > 0);
    const childPid = Number((await readChildPid()).trim());
    helpers.push(childPid);

    const outcome = await Effect.runPromise(cancelJob(started.jobId));
    expect(outcome).toEqual({ cancelled: true });
    await waitFor(async () => !alive(childPid));
  });

  test("refuses a job id that would escape the jobs folder", async () => {
    const failure = await Effect.runPromise(Effect.flip(cancelJob("../../etc/passwd")));
    expect(failure.code).toBe("not_found");
  });

  test("starts a download, then reports it done with the downloaded files", async () => {
    const root = roots[0] ?? tmpdir();
    const resultPath = join(root, "result.json");
    await writeFile(resultPath, JSON.stringify(doneResult(["/inbox/Song.m4a"])), "utf8");
    await fakeUv(
      [
        "for last do :; done",
        'mkdir -p "$last"',
        'cp "' + resultPath + '" "$last/result.json"',
        "",
      ].join("\n"),
    );

    const started = await Effect.runPromise(startJob({ request, concurrency: 1, inboxDir }));
    await waitFor(async () => {
      const views = await Effect.runPromise(listJobs());
      return views.some((view) => view.id === started.jobId && view.state === "done");
    });

    const views = await Effect.runPromise(listJobs());
    expect(views[0]).toMatchObject({ state: "done", url: request.url });
    expect(views[0]?.item?.title).toBe("Song");
  });

  test("waits for a job to end and reports how it ended", async () => {
    await craft("ended", recordOf("ended"), { result: doneResult(["/inbox/Song.m4a"]) });
    expect(await Effect.runPromise(awaitJobEnd({ jobId: "ended", pollMs: 10 }))).toBe("done");
    expect(await Effect.runPromise(awaitJobEnd({ jobId: "missing", pollMs: 10 }))).toBeNull();
  });

  test("requests a library scan once a started download is done", async () => {
    const root = roots[0] ?? tmpdir();
    const resultPath = join(root, "result.json");
    await writeFile(resultPath, JSON.stringify(doneResult(["/inbox/Song.m4a"])), "utf8");
    await fakeUv(
      [
        "for last do :; done",
        'mkdir -p "$last"',
        'cp "' + resultPath + '" "$last/result.json"',
        "",
      ].join("\n"),
    );
    let stored: Schema.Json = null;
    let scans = 0;
    const context: PluginContext = {
      storage: {
        read: async () => stored,
        write: async (value) => {
          stored = value;
        },
      },
      log: () => undefined,
      userId: "test",
      username: "test",
      role: "owner",
      inboxDir,
      requestLibraryScan: async () => {
        scans += 1;
      },
    };

    await plugin.actions.download({ url: request.url }, context);
    await waitFor(async () => scans > 0, 15_000);

    expect(scans).toBe(1);
  }, 20_000);

  test("refuses a second download while the first one runs", async () => {
    await fakeUv("exec sleep 30\n");
    const first = await Effect.runPromise(startJob({ request, concurrency: 1, inboxDir }));
    const failure = await Effect.runPromise(
      Effect.flip(startJob({ request, concurrency: 1, inboxDir })),
    );
    expect(failure.code).toBe("busy");
    await Effect.runPromise(cancelJob(first.jobId));
  });

  test("clears finished, failed and cancelled jobs while keeping running jobs", async () => {
    const pid = liveProcess();
    await craft("done-job", recordOf("done-job"), { result: doneResult(["/inbox/Song.m4a"]) });
    await craft("failed-job", recordOf("failed-job"), {
      result: {
        ok: false,
        startedAt: "2026-01-01T00:00:00Z",
        finishedAt: "2026-01-01T00:00:02Z",
        code: "download_failed",
        message: "HTTP Error 404",
      },
    });
    await craft(
      "cancelled-job",
      recordOf("cancelled-job", { cancelledAt: "2026-01-01T00:00:03Z" }),
    );
    await craft("running-job", recordOf("running-job", { pid }));

    const outcome = await Effect.runPromise(clearFinishedJobs());
    expect(outcome).toEqual({ cleared: 3 });

    const remaining = await Effect.runPromise(listJobs());
    expect(remaining.map((job) => job.id)).toEqual(["running-job"]);
  });
});
