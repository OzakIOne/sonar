import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { jobsRoot } from "./config.ts";
import { cancelJob, listJobs, startJob } from "./jobs.ts";
import type { JobRequest } from "./protocol.ts";

const originalDataDir = process.env["SONAR_DATA_DIR"];
const originalUv = process.env["SONAR_YTDLP_UV"];
const roots: string[] = [];

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "sonar-ytdlp-jobs-"));
  roots.push(root);
  process.env["SONAR_DATA_DIR"] = root;
  process.env["SONAR_INBOX_DIR"] = join(root, "inbox");
});

afterEach(async () => {
  if (originalDataDir === undefined) delete process.env["SONAR_DATA_DIR"];
  else process.env["SONAR_DATA_DIR"] = originalDataDir;
  delete process.env["SONAR_INBOX_DIR"];
  if (originalUv === undefined) delete process.env["SONAR_YTDLP_UV"];
  else process.env["SONAR_YTDLP_UV"] = originalUv;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const request: JobRequest = {
  url: "https://example.org/watch?v=abc",
  audioFormat: "best",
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
    const views = await Effect.runPromise(listJobs);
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
    const views = await Effect.runPromise(listJobs);
    expect(views[0]).toMatchObject({ id: "failed", state: "failed" });
    expect(views[0]?.error).toContain("HTTP Error 404");
  });

  test("treats a dead process without a result as failed", async () => {
    await craft("orphan", recordOf("orphan"));
    const views = await Effect.runPromise(listJobs);
    expect(views[0]).toMatchObject({ id: "orphan", state: "failed" });
    expect(views[0]?.error).toContain("without writing a result");
  });

  test("cancels a job and reports the stop", async () => {
    await craft("dead", recordOf("dead", { cancelledAt: "2026-01-01T00:00:03Z" }));
    const views = await Effect.runPromise(listJobs);
    expect(views[0]?.state).toBe("cancelled");
  });

  test("refuses to cancel an unknown job", async () => {
    const failure = await Effect.runPromise(Effect.flip(cancelJob("nope")));
    expect(failure.code).toBe("not_found");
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

    const started = await Effect.runPromise(startJob({ request, concurrency: 1 }));
    await waitFor(async () => {
      const views = await Effect.runPromise(listJobs);
      return views.some((view) => view.id === started.jobId && view.state === "done");
    });

    const views = await Effect.runPromise(listJobs);
    expect(views[0]).toMatchObject({ state: "done", url: request.url });
    expect(views[0]?.item?.title).toBe("Song");
  });

  test("refuses a second download while the first one runs", async () => {
    await fakeUv("exec sleep 30\n");
    const first = await Effect.runPromise(startJob({ request, concurrency: 1 }));
    const failure = await Effect.runPromise(Effect.flip(startJob({ request, concurrency: 1 })));
    expect(failure.code).toBe("busy");
    await Effect.runPromise(cancelJob(first.jobId));
  });
});
