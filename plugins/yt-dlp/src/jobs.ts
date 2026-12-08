import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Option, Schema } from "effect";
import { defaultInboxDir, jobsRoot, uvBinary } from "./config.ts";
import type { Dirent } from "node:fs";
import {
  JobRecord,
  JobResult,
  Progress,
  type DownloadedItem,
  type JobRequest,
} from "./protocol.ts";
import { invokeDetached, RunnerError } from "./runner.ts";

const STALE_AFTER_MS = 30 * 60 * 1000;

export type JobState = "running" | "done" | "failed" | "cancelled";

export interface JobView {
  readonly id: string;
  readonly url: string;
  readonly state: JobState;
  readonly startedAt: string;
  readonly progress: Progress | null;
  readonly item: DownloadedItem | null;
  readonly files: ReadonlyArray<string>;
  readonly error: string | null;
}

const decode = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  raw: unknown,
): S["Type"] | null => Option.getOrNull(Schema.decodeUnknownOption(schema)(raw));

const readJson = async (path: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
};

const writeJson = (path: string, value: unknown): Promise<void> =>
  writeFile(path, JSON.stringify(value, null, 2), "utf8");

const isAlive = (pid: number): boolean => {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const toError = (error: unknown): RunnerError =>
  error instanceof RunnerError
    ? error
    : new RunnerError({ code: "job_failed", message: String(error) });

const isStale = (progress: Progress | null, record: JobRecord): boolean => {
  const lastSeen = progress === null ? record.startedAt : progress.updatedAt;
  const timestamp = Date.parse(lastSeen);
  return Number.isNaN(timestamp) || Date.now() - timestamp > STALE_AFTER_MS;
};

const viewOf = async (id: string): Promise<JobView | null> => {
  const directory = join(jobsRoot(), id);
  const record = decode(JobRecord, await readJson(join(directory, "job.json")));
  if (record === null) return null;
  const progress = decode(Progress, await readJson(join(directory, "progress.json")));
  const result = decode(JobResult, await readJson(join(directory, "result.json")));
  const base = { id, url: record.url, startedAt: record.startedAt, progress };
  if (result !== null && result.ok) {
    return { ...base, state: "done", item: result.item, files: result.item.files, error: null };
  }
  if (result !== null) {
    return {
      ...base,
      state: "failed",
      item: null,
      files: [],
      error: result.code + ": " + result.message,
    };
  }
  if (record.cancelledAt !== null && !isAlive(record.pid)) {
    return { ...base, state: "cancelled", item: null, files: [], error: null };
  }
  if (isAlive(record.pid) && !isStale(progress, record)) {
    return { ...base, state: "running", item: null, files: [], error: null };
  }
  return {
    ...base,
    state: "failed",
    item: null,
    files: [],
    error: "The downloader stopped without writing a result",
  };
};

const listJobViews = async (): Promise<ReadonlyArray<JobView>> => {
  let entries: ReadonlyArray<Dirent>;
  try {
    entries = await readdir(jobsRoot(), { withFileTypes: true });
  } catch {
    return [];
  }
  const ids = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const views = await Promise.all(ids.map((id) => viewOf(id)));
  return views
    .filter((view): view is JobView => view !== null)
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
};

const uvAvailable = (): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = spawn(uvBinary(), ["--version"], { stdio: "ignore", timeout: 10_000 });
    probe.on("error", () => resolve(false));
    probe.on("close", (code) => resolve(code === 0));
  });

const startJobImpl = async (input: {
  readonly request: JobRequest;
  readonly concurrency: number;
}): Promise<{ readonly jobId: string }> => {
  if (!(await uvAvailable())) {
    throw new RunnerError({
      code: "uv_missing",
      message: "uv is not runnable; install it or set SONAR_YTDLP_UV to its binary",
    });
  }
  const views = await listJobViews();
  const running = views.filter((view) => view.state === "running").length;
  if (running >= input.concurrency) {
    throw new RunnerError({
      code: "busy",
      message: input.concurrency + " download(s) already running; wait for one to finish",
    });
  }
  const jobId = randomUUID();
  const directory = join(jobsRoot(), jobId);
  const inboxDir = defaultInboxDir();
  await mkdir(directory, { recursive: true });
  await writeJson(join(directory, "request.json"), { input: input.request, inboxDir });
  const startedAt = new Date().toISOString();
  const pid = invokeDetached({ jobDir: directory, logPath: join(directory, "log.txt") });
  await writeJson(join(directory, "job.json"), {
    id: jobId,
    url: input.request.url,
    pid,
    startedAt,
    inboxDir,
    cancelledAt: null,
  });
  return { jobId };
};

const JOB_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const cancelJobImpl = async (jobId: string): Promise<{ readonly cancelled: boolean }> => {
  if (!JOB_ID_PATTERN.test(jobId)) {
    throw new RunnerError({ code: "not_found", message: "Unknown job " + jobId });
  }
  const directory = join(jobsRoot(), jobId);
  const record = decode(JobRecord, await readJson(join(directory, "job.json")));
  if (record === null) {
    throw new RunnerError({ code: "not_found", message: "Unknown job " + jobId });
  }
  if (!isAlive(record.pid)) return { cancelled: false };
  try {
    process.kill(record.pid, "SIGTERM");
  } catch (error) {
    throw new RunnerError({
      code: "job_failed",
      message: "Cannot stop the downloader: " + String(error),
    });
  }
  await writeJson(join(directory, "job.json"), {
    ...record,
    cancelledAt: new Date().toISOString(),
  });
  return { cancelled: true };
};

export const startJob = (input: {
  readonly request: JobRequest;
  readonly concurrency: number;
}): Effect.Effect<{ readonly jobId: string }, RunnerError> =>
  Effect.tryPromise({ try: () => startJobImpl(input), catch: toError });

export const listJobs: Effect.Effect<ReadonlyArray<JobView>, RunnerError> = Effect.tryPromise({
  try: () => listJobViews(),
  catch: toError,
});

export const cancelJob = (
  jobId: string,
): Effect.Effect<{ readonly cancelled: boolean }, RunnerError> =>
  Effect.tryPromise({ try: () => cancelJobImpl(jobId), catch: toError });
