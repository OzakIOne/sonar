import { describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin, { parseFileEntries, searchResultWithSource } from "../plugin.ts";
import { searchResultsFromPages } from "./metadata.ts";
import type { PluginContext, PluginStorage } from "../../../packages/contract/src/plugin.ts";

const makeContext = (initial: unknown = null) => {
  let stored: unknown = initial;
  const storage: PluginStorage = {
    read: async () => stored,
    write: async (value) => {
      stored = value;
    },
  };
  const context: PluginContext = {
    storage,
    log: () => undefined,
    userId: "test",
    username: "test",
    role: "owner",
  };
  return { context, read: async () => stored };
};

describe("streamrip plugin actions", () => {
  it("validates download input without touching the network", async () => {
    const { context } = makeContext();
    const result = await plugin.actions.download({ url: "not a url" }, context);
    expect(result).toMatchObject({ status: "failed" });
  });

  it("refuses a login it cannot verify and stores nothing", async () => {
    const { context, read } = makeContext();
    const result = await plugin.actions.login(
      { source: "qobuz", credentials: { qobuz: { emailOrUserId: "", passwordOrToken: "" } } },
      context,
    );
    expect(result).toMatchObject({ source: "qobuz", loggedIn: false });
    expect(await read()).toBeNull();
  });

  it("rejects a login for a source it does not have", async () => {
    const { context } = makeContext();
    const result = await plugin.actions.login({ source: "spotify" }, context);
    expect(result).toMatchObject({ error: expect.stringContaining("Invalid input") });
  });

  it("reports an invalid stored config instead of silently resetting it", async () => {
    const { context } = makeContext({ config: { conversion: { codec: "ogg" } } });
    const result = await plugin.actions.sources({}, context);
    expect(result).toMatchObject({ error: expect.stringContaining("Invalid stored config") });
  });

  it("rejects unknown Spotify and Apple Music URLs", async () => {
    const { context } = makeContext();
    const spotify = await plugin.actions.download(
      { url: "https://open.spotify.com/playlist/abc" },
      context,
    );
    expect(spotify).toMatchObject({ status: "failed" });
    const apple = await plugin.actions.download(
      { url: "https://music.apple.com/us/playlist/abc" },
      context,
    );
    expect(apple).toMatchObject({ status: "failed" });
  });

  it("stores config updates through plugin storage", async () => {
    const { context, read } = makeContext();
    const result = await plugin.actions.config(
      { quality: 4, patch: { filepaths: { truncateTo: 80 } } },
      context,
    );
    expect(result).toMatchObject({ config: { defaultQuality: 4 } });
    const stored = await read();
    expect(stored).toMatchObject({ config: { defaultQuality: 4, filepaths: { truncateTo: 80 } } });
  });

  it("stores source credentials", async () => {
    const { context, read } = makeContext();
    await plugin.actions.config(
      {
        credentials: {
          qobuz: { emailOrUserId: "a@b.c", passwordOrToken: "hash", appId: "app", secrets: ["s"] },
        },
      },
      context,
    );
    const stored = (await read()) as { config: { qobuz: { appId: string; secrets: string[] } } };
    expect(stored.config.qobuz.appId).toBe("app");
    expect(stored.config.qobuz.secrets).toEqual(["s"]);
  });

  it("reports the database contents and clears it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-plugin-"));
    try {
      const { context } = makeContext();
      await plugin.actions.config(
        { patch: { database: { path: join(directory, "downloads.db") } } },
        context,
      );
      const listed = await plugin.actions.database({ op: "list" }, context);
      expect(listed).toEqual({ downloads: [], failed: [] });
      const cleared = await plugin.actions.database({ op: "clear-downloads" }, context);
      expect(cleared).toBeUndefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("rip file json input", () => {
  const withDatabase = async <A>(body: (build: () => PluginContext) => Promise<A>): Promise<A> => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-file-"));
    try {
      return await body(() => {
        const { context } = makeContext({
          config: { database: { path: join(directory, "downloads.db") } },
        });
        return context;
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };

  it("accepts the json written by search --output-file", () => {
    const items = searchResultWithSource(
      "qobuz",
      searchResultsFromPages("qobuz", "album", [
        { albums: { items: [{ id: "9", title: "Rumours" }] } },
      ]),
    );
    expect(items[0]).toMatchObject({ source: "qobuz" });
    expect(parseFileEntries(JSON.stringify(items, null, 2))).toEqual([
      { source: "qobuz", mediaType: "album", id: "9" },
    ]);
  });

  it("accepts the snake_case entries written by upstream rip search", () => {
    expect(
      parseFileEntries('[{"source":"tidal","media_type":"album","id":"7","desc":"Rumours"}]'),
    ).toEqual([{ source: "tidal", mediaType: "album", id: "7" }]);
  });

  it("ignores a file that is not a json list of entries", () => {
    expect(parseFileEntries("https://tidal.com/browse/track/1\n# comment\n")).toBeNull();
    expect(parseFileEntries("[]")).toBeNull();
    expect(parseFileEntries("")).toBeNull();
    expect(parseFileEntries('[{"source":"spotify","mediaType":"track","id":"1"}]')).toBeNull();
  });

  it("downloads every entry by id instead of parsing it as a url", async () => {
    await withDatabase(async (build) => {
      const directory = await mkdtemp(join(tmpdir(), "streamrip-entries-"));
      try {
        const path = join(directory, "search.json");
        await writeFile(
          path,
          JSON.stringify([
            { source: "qobuz", mediaType: "track", id: "123", title: "Dreams", desc: "Fleetwood" },
            { source: "deezer", mediaType: "track", id: "456", title: "Dreams", desc: "Fleetwood" },
          ]),
        );
        const result = await plugin.actions.file({ path }, build());
        expect(result).toMatchObject({
          results: [
            { source: "qobuz", mediaType: "track", id: "123", status: "failed" },
            { source: "deezer", mediaType: "track", id: "456", status: "failed" },
          ],
        });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });

  it("keeps reading a plain file of urls", async () => {
    await withDatabase(async (build) => {
      const directory = await mkdtemp(join(tmpdir(), "streamrip-urls-"));
      try {
        const path = join(directory, "urls.txt");
        await writeFile(path, "not-a-url\n");
        const result = await plugin.actions.file({ path }, build());
        expect(result).toMatchObject({
          url: "not-a-url",
          status: "failed",
          error: expect.stringContaining("Unable to parse URL"),
        });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });

  it("splits on any whitespace and downloads a repeated url once", async () => {
    await withDatabase(async (build) => {
      const directory = await mkdtemp(join(tmpdir(), "streamrip-lines-"));
      try {
        const path = join(directory, "urls.txt");
        await writeFile(path, "not-a-url  not-a-url\tnot-a-url\n# comment\n");
        const result = await plugin.actions.file({ path }, build());
        expect(result).toEqual({
          url: "not-a-url",
          status: "failed",
          files: [],
          error: expect.stringContaining("Unable to parse URL"),
        });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  });

  it("fails when the url file cannot be read", async () => {
    const { context } = makeContext();
    const result = await plugin.actions.file({ path: "/nonexistent/urls.txt" }, context);
    expect(result).toMatchObject({ error: expect.stringContaining("Unable to read") });
  });
});
