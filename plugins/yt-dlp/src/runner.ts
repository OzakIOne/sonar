import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { Effect, Option, Schema } from "effect";
import { childEnvironment, pythonProjectDir, uvBinary } from "./config.ts";

export class RunnerError extends Schema.TaggedError<
  RunnerError,
  { readonly brand: unique symbol }
>()("yt-dlp/RunnerError", {
  code: Schema.String,
  message: Schema.String,
}) {}

export const commandArgs = (
  command: string,
  rest: ReadonlyArray<string> = [],
): ReadonlyArray<string> => [
  "run",
  "--project",
  pythonProjectDir(),
  "--frozen",
  "--no-dev",
  "--quiet",
  "python",
  "-m",
  "sonar_ytdlp",
  command,
  ...rest,
];

const ResultEvent = Schema.Struct({ event: Schema.Literal("result"), value: Schema.Json });
const ErrorEvent = Schema.Struct({
  event: Schema.Literal("error"),
  code: Schema.String,
  message: Schema.String,
});

interface Invocation {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

const tail = (text: string): string => {
  const trimmed = text.trim();
  return trimmed.length > 800 ? trimmed.slice(trimmed.length - 800) : trimmed;
};

const invoke = (options: {
  readonly command: string;
  readonly input: Schema.Json;
  readonly timeoutMs: number;
}): Promise<Invocation> =>
  new Promise((resolve, reject) => {
    const child = spawn(uvBinary(), commandArgs(options.command), {
      env: childEnvironment(),
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
      timeout: options.timeoutMs,
      killSignal: "SIGKILL",
    });
    child.stdin.on("error", () => undefined);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      const missing = error.code === "ENOENT";
      reject(
        new RunnerError({
          code: missing ? "uv_missing" : "uv_failed",
          message: missing
            ? "uv is not on PATH; install uv or set SONAR_YTDLP_UV to its binary"
            : "Cannot start uv: " + error.message,
        }),
      );
    });
    child.on("close", (code, signal) => {
      if (signal === "SIGKILL" && child.pid !== undefined) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // the group is already gone
        }
      }
      resolve({ stdout, stderr, code, signal });
    });
    child.stdin.end(JSON.stringify(options.input));
  });

const decodeJsonText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const parseLine = (line: string): Schema.Json =>
  line.length === 0 ? null : Option.getOrNull(decodeJsonText(line));

const readEvents = (stdout: string) => {
  let value: Schema.Json = null;
  let failure: { readonly code: string; readonly message: string } | null = null;
  let seenResult = false;
  for (const line of stdout.split("\n")) {
    const parsed = parseLine(line.trim());
    if (parsed === null) continue;
    const result = Schema.decodeUnknownOption(ResultEvent)(parsed);
    if (result._tag === "Some") {
      value = result.value.value;
      seenResult = true;
      continue;
    }
    const error = Schema.decodeUnknownOption(ErrorEvent)(parsed);
    if (error._tag === "Some") {
      failure = { code: error.value.code, message: error.value.message };
    }
  }
  return { value, failure, seenResult };
};

export const runRequest = Effect.fn("yt-dlp.runRequest")(function* (options: {
  readonly command: string;
  readonly input: Schema.Json;
  readonly timeoutMs: number;
}) {
  const invocation = yield* Effect.tryPromise({
    try: () => invoke(options),
    catch: (error) =>
      error instanceof RunnerError
        ? error
        : new RunnerError({ code: "uv_failed", message: String(error) }),
  });
  const events = readEvents(invocation.stdout);
  if (events.failure !== null) {
    return yield* Effect.fail(new RunnerError(events.failure));
  }
  if (!events.seenResult) {
    const timedOut = invocation.signal === "SIGKILL";
    return yield* Effect.fail(
      new RunnerError({
        code: timedOut ? "timeout" : "python_failed",
        message: timedOut
          ? "The yt-dlp worker did not answer in time"
          : tail(invocation.stderr) || "The yt-dlp worker produced no result",
      }),
    );
  }
  return events.value;
});

export const invokeDetached = (options: {
  readonly jobDir: string;
  readonly logPath: string;
}): number => {
  const logHandle = openSync(options.logPath, "a");
  try {
    const child = spawn(uvBinary(), commandArgs("download", [options.jobDir]), {
      env: childEnvironment(),
      detached: true,
      stdio: ["ignore", logHandle, logHandle],
    });
    child.on("error", () => undefined);
    if (child.pid === undefined) {
      throw new RunnerError({
        code: "spawn_failed",
        message: "Cannot start the yt-dlp worker; check SONAR_YTDLP_UV and the jobs folder",
      });
    }
    child.unref();
    return child.pid;
  } finally {
    closeSync(logHandle);
  }
};
