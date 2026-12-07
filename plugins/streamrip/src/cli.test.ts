import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PluginActionHandler } from "../../../packages/contract/src/plugin.ts";
import { runCli, type CliActions, type CliStreams } from "./cli.ts";

const execFileAsync = promisify(execFile);
const cli = join(import.meta.dirname, "cli.ts");

const run = async (args: ReadonlyArray<string>): Promise<{ stdout: string; stderr: string }> =>
  execFileAsync(process.execPath, [cli, ...args], { timeout: 30_000 });

const withDirectory = async <A>(body: (directory: string) => Promise<A>): Promise<A> => {
  const directory = await mkdtemp(join(tmpdir(), "streamrip-cli-"));
  try {
    return await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

type Call = { readonly name: string; readonly input: unknown };

const makeActions = (calls: Call[]): CliActions => {
  const record =
    (name: string): PluginActionHandler =>
    async (input) => {
      calls.push({ name, input });
      return { status: "done" };
    };
  return {
    download: record("download"),
    file: record("file"),
    id: record("id"),
    search: record("search"),
    repair: record("repair"),
    database: record("database"),
    config: record("config"),
    sources: record("sources"),
    login: record("login"),
  };
};

const makeStreams = () => {
  const out: string[] = [];
  const err: string[] = [];
  const streams: CliStreams = {
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  };
  return { streams, stdout: () => out.join(""), stderr: () => err.join("") };
};

const readJson = async (path: string): Promise<{ config: Record<string, unknown> }> =>
  JSON.parse(await readFile(path, "utf8")) as { config: Record<string, unknown> };

describe("rip cli", () => {
  it("prints usage", async () => {
    const { stdout } = await run(["--help"]);
    expect(stdout).toContain("rip [options] url <url...>");
  });

  it("prints the config path", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const { stdout } = await run(["--config", path, "config", "path"]);
      expect(stdout.trim()).toBe(path);
    });
  });

  it("resets and shows a valid config", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      await run(["--config", path, "config", "reset"]);
      const { stdout } = await run(["--config", path, "config", "show"]);
      const parsed = JSON.parse(stdout) as { config: { defaultQuality: number } };
      expect(parsed.config.defaultQuality).toBe(2);
    });
  });

  it("fails on an unknown command", async () => {
    await expect(run(["nope"])).rejects.toMatchObject({ code: 1 });
  });

  it("creates the config on first launch under the home StreamripDownloads folder", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "nested", "config.json");
      const { stdout } = await run(["--config", path, "config", "show"]);
      const expected = join(homedir(), "StreamripDownloads");
      const printed = JSON.parse(stdout) as { config: { downloadsFolder: string } };
      expect(printed.config.downloadsFolder).toBe(expected);
      const created = await readJson(path);
      expect(created.config["downloadsFolder"]).toBe(expected);
    });
  });

  it("fails with a clear message when the config file does not decode", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      await writeFile(path, JSON.stringify({ config: { defaultQuality: "loud" } }));
      await expect(run(["--config", path, "sources"])).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining("rip config reset"),
      });
      await writeFile(path, "{ not json");
      await expect(run(["--config", path, "config", "show"])).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining("invalid JSON"),
      });
    });
  });

  it("still resets a config file that does not decode", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      await writeFile(path, JSON.stringify({ config: { defaultQuality: "loud" } }));
      await run(["--config", path, "config", "reset"]);
      const { stdout } = await run(["--config", path, "config", "show"]);
      const parsed = JSON.parse(stdout) as { config: { defaultQuality: number } };
      expect(parsed.config.defaultQuality).toBe(2);
    });
  });

  it("writes the file config, not the command line overrides, on config set", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      await writeFile(path, JSON.stringify({ config: { downloadsFolder: "/from-file" } }));
      await run([
        "--config",
        path,
        "config",
        "set",
        '{"filepaths":{"truncateTo":80}}',
        "--folder",
        "/from-cli",
        "--quality",
        "4",
      ]);
      const written = await readJson(path);
      expect(written.config["downloadsFolder"]).toBe("/from-file");
      expect(written.config["defaultQuality"]).toBe(2);
      expect(written.config["filepaths"]).toMatchObject({ truncateTo: 80 });
    });
  });
});

describe("rip cli options", () => {
  it("forwards --codec to the download and id actions", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const { streams } = makeStreams();
      const actions = makeActions(calls);

      await runCli(
        ["--config", path, "url", "https://tidal.com/browse/track/1", "--codec", "alac"],
        actions,
        streams,
      );
      expect(calls).toEqual([
        {
          name: "download",
          input: { urls: ["https://tidal.com/browse/track/1"], codec: "alac" },
        },
      ]);

      calls.length = 0;
      await runCli(
        ["--config", path, "id", "qobuz", "track", "123", "--codec", "mp3", "--quality", "4"],
        actions,
        streams,
      );
      expect(calls).toEqual([
        {
          name: "id",
          input: { source: "qobuz", mediaType: "track", id: "123", quality: 4, codec: "mp3" },
        },
      ]);
    });
  });

  it("asks for 100 search results by default and honours --num-results", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const { streams } = makeStreams();
      const actions = makeActions(calls);

      await runCli(["--config", path, "search", "qobuz", "album", "rumours"], actions, streams);
      expect(calls[0]).toMatchObject({
        name: "search",
        input: { source: "qobuz", mediaType: "album", query: "rumours", limit: 100 },
      });

      calls.length = 0;
      await runCli(
        ["--config", path, "search", "qobuz", "album", "rumours", "--num-results", "5"],
        actions,
        streams,
      );
      expect(calls[0]).toMatchObject({ name: "search", input: { limit: 5 } });
    });
  });

  it("rejects a --quality outside the 0-4 range instead of ignoring it", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const actions = makeActions(calls);

      for (const invalid of ["9", "-1", "loud", "3.5"]) {
        const { streams, stderr } = makeStreams();
        const code = await runCli(
          ["--config", path, "id", "qobuz", "track", "1", "--quality", invalid],
          actions,
          streams,
        );
        expect(code).toBe(1);
        expect(stderr()).toContain("from 0 to 4");
      }
      expect(calls).toHaveLength(0);
    });
  });
});

describe("rip cli global options", () => {
  it("accepts options before the command and keeps them out of the positionals", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const { streams } = makeStreams();

      await runCli(
        ["--config", path, "-q", "4", "id", "qobuz", "track", "123"],
        makeActions(calls),
        streams,
      );
      expect(calls).toEqual([
        { name: "id", input: { source: "qobuz", mediaType: "track", id: "123", quality: 4 } },
      ]);

      calls.length = 0;
      await runCli(
        ["--config", path, "url", "https://tidal.com/browse/track/1", "-ndb"],
        makeActions(calls),
        streams,
      );
      expect(calls).toEqual([
        { name: "download", input: { urls: ["https://tidal.com/browse/track/1"] } },
      ]);
    });
  });

  it("passes --no-ssl-verify down to the config", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const captured: Array<unknown> = [];
      const actions: CliActions = {
        ...makeActions([]),
        sources: async (_input, context) => {
          captured.push(await context.storage.read());
          return { status: "done" };
        },
      };

      await runCli(
        ["--config", path, "--no-ssl-verify", "sources"],
        actions,
        makeStreams().streams,
      );
      expect(captured).toHaveLength(1);
      expect(captured[0]).toMatchObject({ config: { verifySsl: false } });
    });
  });

  it("downloads the top hit with --first and refuses to combine it with --output-file", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const actions: CliActions = {
        ...makeActions(calls),
        search: async (input) => {
          calls.push({ name: "search", input });
          return [{ id: "42", title: "Rumours" }];
        },
      };

      const code = await runCli(
        ["--config", path, "search", "qobuz", "album", "rumours", "--first"],
        actions,
        makeStreams().streams,
      );
      expect(code).toBe(0);
      expect(calls).toEqual([
        {
          name: "search",
          input: { source: "qobuz", mediaType: "album", query: "rumours", limit: 1 },
        },
        { name: "id", input: { source: "qobuz", mediaType: "album", id: "42" } },
      ]);

      const refusal = makeStreams();
      const refused = await runCli(
        ["--config", path, "search", "qobuz", "album", "rumours", "--first", "-o", "/tmp/x.json"],
        actions,
        refusal.streams,
      );
      expect(refused).toBe(1);
      expect(refusal.stderr()).toContain("cannot be combined");
    });
  });

  it("turns login flags into credentials and reports the source verdict", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const actions: CliActions = {
        ...makeActions(calls),
        login: async (input) => {
          calls.push({ name: "login", input });
          return { source: "deezer", loggedIn: true };
        },
      };

      const code = await runCli(
        ["--config", path, "login", "deezer", "--arl", "cookie"],
        actions,
        makeStreams().streams,
      );
      expect(code).toBe(0);
      expect(calls).toMatchObject([
        { name: "login", input: { source: "deezer", credentials: { deezer: { arl: "cookie" } } } },
      ]);
    });
  });

  it("refuses a login with no credentials and a source the action rejects", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const missing = makeStreams();
      const refused = await runCli(
        ["--config", path, "login", "qobuz"],
        makeActions(calls),
        missing.streams,
      );
      expect(refused).toBe(1);
      expect(missing.stderr()).toContain("needs --email and --password");

      const rejected = makeStreams();
      const code = await runCli(
        ["--config", path, "login", "soundcloud", "--client-id", "c", "--app-version", "v"],
        {
          ...makeActions(calls),
          login: async () => ({ source: "soundcloud", loggedIn: false }),
        },
        rejected.streams,
      );
      expect(code).toBe(1);
      expect(calls).toHaveLength(0);
    });
  });

  it("maps database browse onto the list operation", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      await runCli(
        ["--config", path, "database", "browse"],
        makeActions(calls),
        makeStreams().streams,
      );
      expect(calls).toEqual([{ name: "database", input: { op: "list" } }]);
    });
  });
});
