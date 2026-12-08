import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import { uvBinary } from "./config.ts";
import { commandArgs, runRequest } from "./runner.ts";

const roots: string[] = [];

afterEach(async () => {
  delete process.env["SONAR_YTDLP_UV"];
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const fakeUv = async (body: string): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "sonar-ytdlp-uv-"));
  roots.push(root);
  const path = join(root, "uv");
  await writeFile(path, "#!/bin/sh\n" + body, "utf8");
  await chmod(path, 0o755);
  process.env["SONAR_YTDLP_UV"] = path;
  return path;
};

describe("yt-dlp runner", () => {
  test("runs the pinned python project through uv", () => {
    const args = commandArgs("doctor");
    expect(args.slice(0, 2)).toEqual(["run", "--project"]);
    expect(args).toContain("--frozen");
    expect(args.slice(-4)).toEqual(["python", "-m", "sonar_ytdlp", "doctor"]);
  });

  test("forwards the job directory after the command", () => {
    expect(commandArgs("download", ["/tmp/job"]).slice(-2)).toEqual(["download", "/tmp/job"]);
  });

  test("lets SONAR_YTDLP_UV replace the uv binary", async () => {
    const path = await fakeUv("exit 0\n");
    expect(uvBinary()).toBe(path);
  });

  test("feeds the request on stdin and returns the result event", async () => {
    await fakeUv(
      ["payload=$(cat)", 'printf \'{"event":"result","value":{"seen":%s}}\\n\' "$payload"'].join(
        "\n",
      ),
    );
    const value = await Effect.runPromise(
      runRequest({ command: "doctor", input: { ping: 1 }, timeoutMs: 10_000 }),
    );
    expect(value).toEqual({ seen: { ping: 1 } });
  });

  test("surfaces the worker error code and message", async () => {
    await fakeUv(
      'printf \'%s\\n\' \'{"event":"error","code":"invalid_input","message":"needs a url"}\'\n',
    );
    const failure = await Effect.runPromise(
      Effect.flip(runRequest({ command: "info", input: {}, timeoutMs: 10_000 })),
    );
    expect(failure.code).toBe("invalid_input");
    expect(failure.message).toBe("needs a url");
  });

  test("reports a missing uv binary instead of crashing", async () => {
    process.env["SONAR_YTDLP_UV"] = join(tmpdir(), "definitely-not-uv");
    const failure = await Effect.runPromise(
      Effect.flip(runRequest({ command: "doctor", input: {}, timeoutMs: 10_000 })),
    );
    expect(failure.code).toBe("uv_missing");
  });

  test("survives a worker that exits before reading its request", async () => {
    await fakeUv("exit 7\n");
    const failure = await Effect.runPromise(
      Effect.flip(
        runRequest({ command: "info", input: { blob: "x".repeat(4_000_000) }, timeoutMs: 10_000 }),
      ),
    );
    expect(failure.code).toBe("python_failed");
  });

  test("kills a worker that overruns its timeout", async () => {
    await fakeUv("exec sleep 30\n");
    const failure = await Effect.runPromise(
      Effect.flip(runRequest({ command: "doctor", input: {}, timeoutMs: 300 })),
    );
    expect(failure.code).toBe("timeout");
  });

  test("reports the worker stderr when no result event arrives", async () => {
    await fakeUv("echo boom >&2\nexit 1\n");
    const failure = await Effect.runPromise(
      Effect.flip(runRequest({ command: "doctor", input: {}, timeoutMs: 10_000 })),
    );
    expect(failure.code).toBe("python_failed");
    expect(failure.message).toContain("boom");
  });
});
