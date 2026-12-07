import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const cli = join(import.meta.dirname, "cli.ts");

const run = async (args: ReadonlyArray<string>): Promise<{ stdout: string; stderr: string }> =>
  execFileAsync(process.execPath, [cli, ...args], { timeout: 30_000 });

describe("rip cli", () => {
  it("prints usage", async () => {
    const { stdout } = await run(["--help"]);
    expect(stdout).toContain("rip url <url...>");
  });

  it("prints the config path", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-cli-"));
    try {
      const path = join(directory, "config.json");
      const { stdout } = await run(["--config", path, "config", "path"]);
      expect(stdout.trim()).toBe(path);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("resets and shows a valid config", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-cli-"));
    try {
      const path = join(directory, "config.json");
      await run(["--config", path, "config", "reset"]);
      const { stdout } = await run(["--config", path, "config", "show"]);
      const parsed = JSON.parse(stdout) as { config: { defaultQuality: number } };
      expect(parsed.config.defaultQuality).toBe(2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("fails on an unknown command", async () => {
    await expect(run(["nope"])).rejects.toMatchObject({ code: 1 });
  });
});
