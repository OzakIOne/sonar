import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PluginActionHandler } from "../../../packages/contract/src/plugin.ts";
import { runCli, type CliActions, type CliStreams } from "./cli.ts";

const execFileAsync = promisify(execFile);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

const parseJson = (text: string): unknown => {
  const parsed: unknown = JSON.parse(text);
  return parsed;
};

const configOf = (text: string): Record<string, unknown> => {
  const parsed = parseJson(text);
  const config = isRecord(parsed) ? parsed["config"] : undefined;
  if (!isRecord(config)) throw new Error(`expected a { config } object, got ${text}`);
  return config;
};

const readConfigFile = async (path: string): Promise<Record<string, unknown>> =>
  configOf(await readFile(path, "utf8"));

describe("rip cli", () => {
  it("prints usage", async () => {
    const { stdout } = await run(["--help"]);
    expect(stdout).toContain("rip [options] url <url...>");
    expect(stdout).toContain("certificate checks stay on");
  });

  it("prints the config path", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const { stdout } = await run(["--config", path, "config", "path"]);
      expect(stdout.trim()).toBe(path);
      const inline = await run([`--config=${path}`, "config", "path"]);
      expect(inline.stdout.trim()).toBe(path);
    });
  });

  it("resets and shows a valid config", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      await run(["--config", path, "config", "reset"]);
      const { stdout } = await run(["--config", path, "config", "show"]);
      expect(configOf(stdout)["defaultQuality"]).toBe(2);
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
      expect(configOf(stdout)["downloadsFolder"]).toBe(expected);
      const created = await readConfigFile(path);
      expect(created["downloadsFolder"]).toBe(expected);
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
      expect(configOf(stdout)["defaultQuality"]).toBe(2);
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
      const written = await readConfigFile(path);
      expect(written["downloadsFolder"]).toBe("/from-file");
      expect(written["defaultQuality"]).toBe(2);
      expect(written["filepaths"]).toMatchObject({ truncateTo: 80 });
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

      await runCli({
        argv: ["--config", path, "url", "https://tidal.com/browse/track/1", "--codec", "alac"],
        actions,
        streams,
      });
      expect(calls).toEqual([
        {
          name: "download",
          input: { urls: ["https://tidal.com/browse/track/1"], codec: "alac" },
        },
      ]);

      calls.length = 0;
      await runCli({
        argv: ["--config", path, "id", "qobuz", "track", "123", "--codec", "mp3", "--quality", "4"],
        actions,
        streams,
      });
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

      await runCli({
        argv: ["--config", path, "search", "qobuz", "album", "rumours"],
        actions,
        streams,
      });
      expect(calls[0]).toMatchObject({
        name: "search",
        input: { source: "qobuz", mediaType: "album", query: "rumours", limit: 100 },
      });

      calls.length = 0;
      await runCli({
        argv: ["--config", path, "search", "qobuz", "album", "rumours", "--num-results", "5"],
        actions,
        streams,
      });
      expect(calls[0]).toMatchObject({ name: "search", input: { limit: 5 } });
    });
  });

  it("rejects a --quality outside the 0-4 range instead of ignoring it", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const actions = makeActions(calls);

      for (const invalid of ["5", "9", "-1", "loud", "3.5"]) {
        const { streams, stderr } = makeStreams();
        const code = await runCli({
          argv: ["--config", path, "id", "qobuz", "track", "1", "--quality", invalid],
          actions,
          streams,
        });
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

      await runCli({
        argv: ["--config", path, "-q", "4", "id", "qobuz", "track", "123"],
        actions: makeActions(calls),
        streams,
      });
      expect(calls).toEqual([
        { name: "id", input: { source: "qobuz", mediaType: "track", id: "123", quality: 4 } },
      ]);

      calls.length = 0;
      await runCli({
        argv: ["--config", path, "url", "https://tidal.com/browse/track/1", "-ndb"],
        actions: makeActions(calls),
        streams,
      });
      expect(calls).toEqual([
        { name: "download", input: { urls: ["https://tidal.com/browse/track/1"] } },
      ]);
    });
  });

  it("passes --no-ssl-verify down to the config and says it does nothing", async () => {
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

      const streams = makeStreams();
      await runCli({
        argv: ["--config", path, "--no-ssl-verify", "sources"],
        actions,
        streams: streams.streams,
      });
      expect(captured).toHaveLength(1);
      expect(captured[0]).toMatchObject({ config: { verifySsl: false } });
      expect(streams.stderr()).toContain("--no-ssl-verify is accepted for compatibility");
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

      const code = await runCli({
        argv: ["--config", path, "search", "qobuz", "album", "rumours", "--first"],
        actions,
        streams: makeStreams().streams,
      });
      expect(code).toBe(0);
      expect(calls).toEqual([
        {
          name: "search",
          input: { source: "qobuz", mediaType: "album", query: "rumours", limit: 1 },
        },
        { name: "id", input: { source: "qobuz", mediaType: "album", id: "42" } },
      ]);

      const refusal = makeStreams();
      const refused = await runCli({
        argv: [
          "--config",
          path,
          "search",
          "qobuz",
          "album",
          "rumours",
          "--first",
          "-o",
          "/tmp/x.json",
        ],
        actions,
        streams: refusal.streams,
      });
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

      const code = await runCli({
        argv: ["--config", path, "login", "deezer", "--arl", "cookie"],
        actions,
        streams: makeStreams().streams,
      });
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
      const refused = await runCli({
        argv: ["--config", path, "login", "qobuz"],
        actions: makeActions(calls),
        streams: missing.streams,
      });
      expect(refused).toBe(1);
      expect(missing.stderr()).toContain("needs --email and --password");

      const rejected = makeStreams();
      const code = await runCli({
        argv: ["--config", path, "login", "soundcloud", "--client-id", "c", "--app-version", "v"],
        actions: {
          ...makeActions(calls),
          login: async () => ({ source: "soundcloud", loggedIn: false }),
        },
        streams: rejected.streams,
      });
      expect(code).toBe(1);
      expect(calls).toHaveLength(0);
    });
  });

  it("maps database browse onto the list operation", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      await runCli({
        argv: ["--config", path, "database", "browse"],
        actions: makeActions(calls),
        streams: makeStreams().streams,
      });
      expect(calls).toEqual([{ name: "database", input: { op: "list" } }]);
    });
  });

  it("prints the database result instead of undefined", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const cleared = makeStreams();
      const clearCode = await runCli({
        argv: ["--config", path, "database", "clear-downloads"],
        actions: { ...makeActions([]), database: async () => undefined },
        streams: cleared.streams,
      });
      expect(clearCode).toBe(0);
      expect(parseJson(cleared.stdout())).toEqual({ cleared: true });

      const counted = makeStreams();
      const countCode = await runCli({
        argv: ["--config", path, "database", "remove-failed", "qobuz", "track", "7"],
        actions: { ...makeActions([]), database: async () => 2 },
        streams: counted.streams,
      });
      expect(countCode).toBe(0);
      expect(parseJson(counted.stdout())).toEqual({ removed: 2 });

      const reported = makeStreams();
      await runCli({
        argv: ["--config", path, "database", "remove-failed", "qobuz", "track", "7"],
        actions: { ...makeActions([]), database: async () => ({ removed: 1 }) },
        streams: reported.streams,
      });
      expect(parseJson(reported.stdout())).toEqual({ removed: 1 });
    });
  });

  it("passes the full key to database remove-failed", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const code = await runCli({
        argv: ["--config", path, "database", "remove-failed", "qobuz", "track", "7"],
        actions: makeActions(calls),
        streams: makeStreams().streams,
      });
      expect(code).toBe(0);
      expect(calls).toEqual([
        {
          name: "database",
          input: { op: "remove-failed", source: "qobuz", mediaType: "track", id: "7" },
        },
      ]);

      calls.length = 0;
      for (const partial of [["qobuz"], ["qobuz", "track"], ["qobuz", "track", "7", "8"]]) {
        const { streams, stderr } = makeStreams();
        const refused = await runCli({
          argv: ["--config", path, "database", "remove-failed", ...partial],
          actions: makeActions(calls),
          streams,
        });
        expect(refused).toBe(1);
        expect(stderr()).toContain("remove-failed needs <source> <mediaType> <id>");
      }
      expect(calls).toHaveLength(0);
    });
  });
});

describe("rip cli persistence and exit codes", () => {
  it("writes the credentials of a successful login to the config file", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const calls: Call[] = [];
      const actions: CliActions = {
        ...makeActions(calls),
        login: async (input, context) => {
          calls.push({ name: "login", input });
          await context.storage.write({
            config: { qobuz: { emailOrUserId: "a@b.c", passwordOrToken: "hash", appId: "app" } },
          });
          return { source: "qobuz", loggedIn: true };
        },
      };

      const code = await runCli({
        argv: ["--config", path, "login", "qobuz", "--email", "a@b.c", "--password", "hash"],
        actions,
        streams: makeStreams().streams,
      });

      expect(code).toBe(0);
      const written = await readConfigFile(path);
      expect(written["qobuz"]).toMatchObject({
        emailOrUserId: "a@b.c",
        passwordOrToken: "hash",
        appId: "app",
      });
    });
  });

  it("exits 1 when a config or sources action reports an error", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "config.json");
      const failing: CliActions = {
        ...makeActions([]),
        config: async () => ({ error: "Invalid stored config: boom" }),
        sources: async () => ({ error: "unable to list sources" }),
      };

      const shown = makeStreams();
      expect(
        await runCli({
          argv: ["--config", path, "config", "show"],
          actions: failing,
          streams: shown.streams,
        }),
      ).toBe(1);
      expect(shown.stdout()).toContain("Invalid stored config");

      const rejectedSet = makeStreams();
      const setCode = await runCli({
        argv: ["--config", path, "config", "set", '{"filepaths":{"truncateTo":80}}'],
        actions: failing,
        streams: rejectedSet.streams,
      });
      expect(setCode).toBe(1);

      const listed = makeStreams();
      expect(
        await runCli({
          argv: ["--config", path, "sources"],
          actions: failing,
          streams: listed.streams,
        }),
      ).toBe(1);
    });
  });

  it("refuses --config without a path", async () => {
    await withDirectory(async () => {
      const { streams, stderr } = makeStreams();
      const code = await runCli({ argv: ["--config"], actions: makeActions([]), streams });
      expect(code).toBe(1);
      expect(stderr()).toContain("--config needs a path");
    });
  });
});
