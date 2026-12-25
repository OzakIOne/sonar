import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Option, Schema } from "effect";
import { jobsRoot, uvBinary } from "./config.ts";
import {
  JobRecord,
  JobResult,
  Progress,
  type DownloadedItem,
  type JobRequest,
} from "./protocol.ts";
import { invokeDetached, RunnerError } from "./runner.ts";

const JOB_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STALE_SILENCE_MS = 30 * 60 * 1000;
const CANCEL_GRACE_MS = 1_000;
const KEEP_FINISHED_JOBS_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_LISTED_JOBS = 50;
const JOB_END_POLL_MS = 2_000;

export type JobState = "running" | "done" | "failed" | "cancelled";

export interface JobView {
  readonly id: string;
  readonly url: string;
  readonly state: JobState;
  readonly startedAt: string;
  readonly stalled: boolean;
  readonly progress: Progress | null;
  readonly item: DownloadedItem | null;
  readonly files: ReadonlyArray<string>;
  readonly error: string | null;
}

const decode = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  raw: unknown,
): S["Type"] | null => Option.getOrNull(Schema.decodeUnknownOption(schema)(raw));

const decodeJsonText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const readJson = async (path: string): Promise<Schema.Json> => {
  try {
    return Option.getOrNull(decodeJsonText(await readFile(path, "utf8")));
  } catch {
    return null;
  }
};

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

const mtimeOf = async (path: string): Promise<number | null> => {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return null;
  }
};

const writeJson = async (path: string, value: Schema.Json): Promise<void> => {
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2), "utf8");
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
};

const sleep = (millis: number): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, millis);
  });

const isAlive = (pid: number): boolean => {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const signalGroup = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
};

const silenceMillis = (progress: Progress | null, record: JobRecord): number => {
  const lastSeen = progress === null ? record.startedAt : progress.updatedAt;
  const timestamp = Date.parse(lastSeen);
  return Number.isNaN(timestamp) ? Number.POSITIVE_INFINITY : Date.now() - timestamp;
};

const toError = <E>(error: E): RunnerError =>
  error instanceof RunnerError
    ? error
    : new RunnerError({ code: "job_failed", message: String(error) });

const viewOf = async (id: string): Promise<JobView | null> => {
  const directory = join(jobsRoot(), id);
  const record = decode(JobRecord, await readJson(join(directory, "job.json")));
  if (record === null) return null;
  const progress = decode(Progress, await readJson(join(directory, "progress.json")));
  const result = decode(JobResult, await readJson(join(directory, "result.json")));
  const stalled = isAlive(record.pid) && silenceMillis(progress, record) > STALE_SILENCE_MS;
  const base = { id, url: record.url, startedAt: record.startedAt, stalled, progress };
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
  if (record.cancelledAt !== null) {
    return { ...base, state: "cancelled", item: null, files: [], error: null };
  }
  if (isAlive(record.pid)) {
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

const jobDirectories = async (): Promise<ReadonlyArray<Dirent>> => {
  try {
    return await readdir(jobsRoot(), { withFileTypes: true });
  } catch {
    return [];
  }
};

const listJobViews = async (): Promise<ReadonlyArray<JobView>> => {
  const directories = (await jobDirectories()).filter((entry) => entry.isDirectory());
  const views = await Promise.all(directories.map((entry) => viewOf(entry.name)));
  return views
    .filter((view): view is JobView => view !== null)
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .slice(0, MAX_LISTED_JOBS);
};

const pruneFinished = async (): Promise<void> => {
  const directories = (await jobDirectories()).filter((entry) => entry.isDirectory());
  await Promise.all(
    directories.map(async (entry) => {
      const directory = join(jobsRoot(), entry.name);
      const view = await viewOf(entry.name);
      if (view !== null && view.state === "running") return;
      const startedAt = view === null ? await mtimeOf(directory) : Date.parse(view.startedAt);
      if (startedAt === null || !Number.isFinite(startedAt)) return;
      if (Date.now() - startedAt < KEEP_FINISHED_JOBS_MS) return;
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }),
  );
};

const uvAvailable = async (): Promise<boolean> =>
  new Promise((resolvePromise) => {
    const probe = spawn(uvBinary(), ["--version"], { stdio: "ignore", timeout: 10_000 });
    probe.on("error", () => resolvePromise(false));
    probe.on("close", (code) => resolvePromise(code === 0));
  });

const startJobImpl = async (input: {
  readonly request: JobRequest;
  readonly concurrency: number;
  readonly inboxDir: string;
}): Promise<{ readonly jobId: string }> => {
  if (!(await uvAvailable())) {
    throw new RunnerError({
      code: "uv_missing",
      message: "uv is not runnable; install it or set SONAR_YTDLP_UV to its binary",
    });
  }
  await pruneFinished();
  const running = (await listJobViews()).filter(
    (view) => view.state === "running" && !view.stalled,
  ).length;
  if (running >= input.concurrency) {
    throw new RunnerError({
      code: "busy",
      message: input.concurrency + " download(s) already running; wait for one to finish",
    });
  }
  const jobId = randomUUID();
  const directory = join(jobsRoot(), jobId);
  const inboxDir = input.inboxDir;
  await mkdir(directory, { recursive: true });
  await writeJson(join(directory, "request.json"), { input: input.request, inboxDir });
  const startedAt = new Date().toISOString();
  const record = {
    id: jobId,
    url: input.request.url,
    pid: 0,
    startedAt,
    inboxDir,
    cancelledAt: null,
  };
  await writeJson(join(directory, "job.json"), record);
  const pid = await invokeDetached({ jobDir: directory, logPath: join(directory, "log.txt") });
  await writeJson(join(directory, "job.json"), { ...record, pid });
  return { jobId };
};

const cancelJobImpl = async (jobId: string): Promise<{ readonly cancelled: boolean }> => {
  if (!JOB_ID_PATTERN.test(jobId)) {
    throw new RunnerError({ code: "not_found", message: "Unknown job " + jobId });
  }
  const directory = join(jobsRoot(), jobId);
  const record = decode(JobRecord, await readJson(join(directory, "job.json")));
  if (record === null) {
    throw new RunnerError({ code: "not_found", message: "Unknown job " + jobId });
  }
  if (record.cancelledAt !== null) return { cancelled: false };
  if (await exists(join(directory, "result.json"))) return { cancelled: false };
  if (!isAlive(record.pid)) return { cancelled: false };
  const progress = decode(Progress, await readJson(join(directory, "progress.json")));
  if (silenceMillis(progress, record) > STALE_SILENCE_MS) return { cancelled: false };

  signalGroup(record.pid, "SIGTERM");
  await sleep(CANCEL_GRACE_MS);
  if (isAlive(record.pid)) signalGroup(record.pid, "SIGKILL");
  await rm(join(directory, "staging"), { recursive: true, force: true }).catch(() => undefined);
  await writeJson(join(directory, "job.json"), {
    ...record,
    cancelledAt: new Date().toISOString(),
  });
  return { cancelled: true };
};

const clearFinishedJobsImpl = async (): Promise<{ readonly cleared: number }> => {
  const directories = (await jobDirectories()).filter((entry) => entry.isDirectory());
  let cleared = 0;
  await Promise.all(
    directories.map(async (entry) => {
      const directory = join(jobsRoot(), entry.name);
      const view = await viewOf(entry.name);
      if (view !== null && view.state === "running") return;
      await rm(directory, { recursive: true, force: true });
      cleared += 1;
    }),
  );
  return { cleared };
};

const waitForJobEnd = async (input: {
  readonly jobId: string;
  readonly pollMs: number;
}): Promise<JobState | null> => {
  for (;;) {
    const view = await viewOf(input.jobId);
    if (view === null) return null;
    if (view.state !== "running") return view.state;
    await sleep(input.pollMs);
  }
};

export const startJob = Effect.fn("yt-dlp.startJob")(function* (input: {
  readonly request: JobRequest;
  readonly concurrency: number;
  readonly inboxDir: string;
}) {
  return yield* Effect.tryPromise({ try: () => startJobImpl(input), catch: toError });
});

export const listJobs = Effect.fn("yt-dlp.listJobs")(function* () {
  return yield* Effect.tryPromise({ try: () => listJobViews(), catch: toError });
});

export const cancelJob = Effect.fn("yt-dlp.cancelJob")(function* (jobId: string) {
  return yield* Effect.tryPromise({ try: () => cancelJobImpl(jobId), catch: toError });
});

export const clearFinishedJobs = Effect.fn("yt-dlp.clearFinishedJobs")(function* () {
  return yield* Effect.tryPromise({ try: () => clearFinishedJobsImpl(), catch: toError });
});

export const awaitJobEnd = Effect.fn("yt-dlp.awaitJobEnd")(function* (input: {
  readonly jobId: string;
  readonly pollMs?: number;
}) {
  return yield* Effect.tryPromise({
    try: () => waitForJobEnd({ jobId: input.jobId, pollMs: input.pollMs ?? JOB_END_POLL_MS }),
    catch: toError,
  });
});
